import type { IssueSessionView } from '@api/agent.ts';
import { FilesTable, GlanceBody, GlanceTop, Questions } from '@forgestead/ui/design/DesignGlance.tsx';
import { type ReactNode, useEffect, useMemo, useState } from 'react';

import { api } from '../../lib/api.ts';
import { type DiffFile, parseDiff } from './diff.ts';
import { mdCached, verifyMdCached } from './md.ts';
import { ciLabel, type DesignView, designView, type DocSection, docSections, sectionsText, summaryView, verifyRows } from './view.ts';

/**
 * 작업 화면의 본문: 설계 단계와 개발 중에는 설계안, 그 뒤에는 변경 내용. 어느 쪽이든 나머지 문서는 아래에 접어 둔다.
 * 글은 서버가 준 그대로이고 `md.ts` 가 모든 글을 이스케이프한다.
 */

/** 설계 확인 대기에서 고른 답(질문 번호 → 선택지 번호) */
export type Picks = Readonly<Record<number, number>>;

/**
 * 설계안 본문. 묻는 것은 설계 확인 대기에서만 고를 수 있다. 선택지로 읽지 못한 「확인 필요」는 대기 중이면 옆의 확인 카드가,
 * 아니면 본문이 글로 보인다.
 */
export function DesignBody({
  s,
  picks,
  onPick,
}: {
  readonly s: IssueSessionView;
  readonly picks: Picks;
  readonly onPick: (question: number, option: number) => void;
}) {
  const v = useMemo(() => designView(s.designText ?? ''), [s.designText]);
  const waiting = s.state === 'DESIGN_WAIT';
  return (
    <div className="readbody" id="design">
      {v.glance !== null ? <GlanceTop g={v.glance} type={v.type} /> : null}
      {waiting && v.choices !== null ? <Questions list={v.choices} picks={picks} onPick={onPick} name={`ask-${s.id}`} /> : null}
      <DesignDoc v={v} />
      {!waiting && v.questions !== '' ? <Doc text={sectionsText([{ title: '확인 필요', body: v.questions }])} /> : null}
      {s.changeSummary ? (
        <Fold title="이전 변경 요약">
          <Doc text={s.changeSummary} />
        </Fold>
      ) : null}
      <VerifyReport s={s} />
    </div>
  );
}

/** 「한눈에」가 있으면 표와 그림을 보이고 글은 모두 접는다. 없으면 수정 설계와 영향을 글로 보인다. */
function DesignDoc({ v }: { readonly v: DesignView }) {
  if (v.glance === null) {
    return (
      <>
        <Doc text={v.lead} />
        <Folds list={v.folded} />
      </>
    );
  }
  const { files, rest } = v.glance;
  return (
    <>
      <GlanceBody g={v.glance} />
      {rest.length > 0 ? <Doc text={sectionsText(rest)} /> : null}
      {files.length > 0 ? (
        <Fold title={`바뀌는 파일 ${files.length}개`}>
          <FilesTable files={files} />
        </Fold>
      ) : null}
      <Folds list={docSections(v.lead).map((x) => (x.title === '수정 설계' ? { ...x, title: '단계별 자세한 설계' } : x))} />
      <Folds list={v.folded} />
    </>
  );
}

const ROWS_MAX = 12;

/** 변경 내용 본문: 변경 요약, 바뀐 파일, 검증 결론, 접어 둔 검증 보고와 설계안 */
export function ResultBody({ s, onDiff }: { readonly s: IssueSessionView; readonly onDiff: () => void }) {
  const v = useMemo(() => summaryView(s.changeSummary ?? ''), [s.changeSummary]);
  const design = useMemo(() => designView(s.designText ?? ''), [s.designText]);
  const checks = verifyRows(s.verifyResult);
  const [ci, ciCls] = s.prAutomation ? ciLabel(s) : [null, ''];
  return (
    <div className="readbody" id="summary">
      <Doc text={v.lead} />
      <ChangedFiles s={s} onDiff={onDiff} />
      {checks.length > 0 || ci !== null ? (
        <section className="rows" id="checkRows">
          <h2>검증</h2>
          <dl>
            {checks.map((c) => (
              <div key={c.name}>
                <dt>{c.name}</dt>
                <dd>
                  <span className={`badge ${c.cls}`}>{c.text}</span>
                </dd>
              </div>
            ))}
            {ci !== null ? (
              <div>
                <dt>CI</dt>
                <dd>
                  <span className={`badge ${ciCls}`}>{ci}</span>
                </dd>
              </div>
            ) : null}
          </dl>
        </section>
      ) : null}
      <VerifyReport s={s} />
      <Folds list={v.folded} />
      {s.designText ? (
        <Fold title="설계안">
          {design.glance === null ? (
            <Doc text={s.designText} />
          ) : (
            <>
              <GlanceTop g={design.glance} type={design.type} />
              <DesignDoc v={design} />
              {design.questions !== '' ? <Doc text={sectionsText([{ title: '확인 필요', body: design.questions }])} /> : null}
            </>
          )}
        </Fold>
      ) : null}
    </div>
  );
}

/** 바뀐 파일과 줄 수. 누르면 변경 파일(Diff)을 연다. 읽지 못했거나 이 PC 에 변경이 없으면 여는 버튼만 둔다. */
function ChangedFiles({ s, onDiff }: { readonly s: IssueSessionView; readonly onDiff: () => void }) {
  const [got, setGot] = useState<{ readonly id: number; readonly files: readonly DiffFile[] } | null>(null);
  useEffect(() => {
    let live = true;
    api.agent.diff(s.id).then(
      (d) => {
        if (live) {
          setGot({ id: s.id, files: d.available ? parseDiff(d.diff).files : [] });
        }
      },
      () => {
        if (live) {
          setGot({ id: s.id, files: [] });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [s.id, s.updatedAt, s.headSha]);
  const files = got !== null && got.id === s.id ? got.files : [];
  return (
    <section className="rows" id="changedFiles">
      <h2>변경 파일{files.length > 0 ? ` ${files.length}개` : ''}</h2>
      {files.length > 0 ? (
        <ul>
          {files.slice(0, ROWS_MAX).map((f) => (
            <li key={f.path}>
              <button type="button" onClick={onDiff}>
                <code>{f.path}</code>
                <span className="cnt">
                  <span className="a">+{f.add}</span> <span className="d">−{f.del}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <button type="button" className="btn sm" onClick={onDiff}>
        {files.length > ROWS_MAX ? `Diff 보기 (${files.length - ROWS_MAX}개 더)` : 'Diff 보기'}
      </button>
    </section>
  );
}

function VerifyReport({ s }: { readonly s: IssueSessionView }) {
  if (!s.verifyResult) {
    return null;
  }
  // 실패한 보고는 바로 읽게 펼쳐 둔다
  return (
    <Fold title="검증 보고" open={verifyRows(s.verifyResult).some((r) => r.cls === 'err')}>
      <div className="md" id="verify" dangerouslySetInnerHTML={{ __html: verifyMdCached(s.verifyResult) }} />
    </Fold>
  );
}

const Folds = ({ list }: { readonly list: readonly DocSection[] }) =>
  list.map((x, i) => (
    <Fold key={`${i}:${x.title}`} title={x.title}>
      {/* 「커밋 메시지」처럼 절 이름을 보고 꾸미는 것이 있어 제목과 함께 넘긴다(제목은 CSS 가 가린다) */}
      <Doc text={sectionsText([x])} />
    </Fold>
  ));

function Fold({ title, open, children }: { readonly title: string; readonly open?: boolean; readonly children: ReactNode }) {
  return (
    <details className="fold" open={open}>
      <summary>{title}</summary>
      <div className="foldin">{children}</div>
    </details>
  );
}

function Doc({ text }: { readonly text: string }) {
  return text === '' ? null : <div className="md" dangerouslySetInnerHTML={{ __html: mdCached(text) }} />;
}
