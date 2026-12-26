import { CHECK_STATE_LABELS, type CheckState, RELATION_LABELS, stanceText } from '@api/research.ts';
import type { ComparisonView } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import type { ReactNode } from 'react';

import { api } from '../../../lib/api.ts';
import { ago, authorsText, fullTime } from '../../../lib/format.ts';
import { AppLink } from '../../../ui/bits.tsx';
import { ClaimTag } from '../../../ui/claims.tsx';
import { Back, Book, Doc, External, Flask, Warn } from '../../../ui/icons.tsx';
import { gapIdea, newExperimentHref } from '../../experiments/next-idea.ts';
import { useClaimNames } from '../../overview/use-claims.ts';
import { checkSummary, isAlert, shortName } from './summary.ts';
import { Overlap } from './TableViews.tsx';

/** 고르지 않았을 때: 많이 겹치는 순서의 목록. 그림과 같은 내용을 글로 읽는다. */
export function RankList({ items, onSelect }: { readonly items: readonly ComparisonView[]; readonly onSelect: (id: number) => void }) {
  return (
    <>
      <h3 className="lm-side-h">
        많이 겹치는 순서 <span className="muted">{items.length}</span>
      </h3>
      <ol className="lm-rank">
        {items.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onSelect(c.referenceId)}>
              <span className="lm-rank-t">{c.referenceTitle}</span>
              <span className="lm-rank-m">
                <span>{shortName(c)}</span>
                <span>{RELATION_LABELS[c.relation]}</span>
                <Checked state={checkSummary(c)} />
                <Overlap c={c} />
              </span>
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}

function Points({
  title,
  items,
  children,
}: {
  readonly title: string;
  readonly items: readonly string[];
  readonly children?: (t: string) => ReactNode;
}) {
  if (items.length === 0) {
    return null;
  }
  return (
    <section>
      <h4>{title}</h4>
      <ul>
        {items.map((t, i) => (
          <li key={i}>
            {t}
            {children?.(t)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 원문 검증의 상태. */
function Checked({ state }: { readonly state: CheckState | null }) {
  return state === null ? null : <span className={`lm-check ${state.toLowerCase()}`}>{CHECK_STATE_LABELS[state]}</span>;
}

/** 내 주장마다의 뒷받침, 어긋남, 겹침. 해석이 다르면 고친 해석을 앞에, 처음 해석을 뒤에 둔다. */
function EvidenceList({ c, pdf, projectId }: { readonly c: ComparisonView; readonly pdf: string | null; readonly projectId: number }) {
  const names = useClaimNames(projectId);
  if (c.evidence.length === 0) {
    return null;
  }
  return (
    <section>
      <h4>내 주장과의 관계</h4>
      <ul className="lm-ev">
        {c.evidence.map((e) => (
          <li key={e.id}>
            <div className="lm-ev-h">
              <b>
                {e.claim === null ? null : (
                  <>
                    <ClaimTag names={names} id={e.claim} />{' '}
                  </>
                )}
                {stanceText(e)}
              </b>
              <Checked state={e.state} />
            </div>
            <span>{e.correction !== null && e.state === 'DIFFERS' ? e.correction : e.point}</span>
            {e.correction !== null && e.state === 'DIFFERS' ? <span className="lm-ev-was">처음 해석: {e.point}</span> : null}
            {e.quote === null ? null : (
              <blockquote lang="en">
                {e.quote}
                {e.page === null ? null : (
                  <cite>
                    {pdf === null ? (
                      `${e.page}쪽`
                    ) : (
                      <a href={`${pdf}#page=${e.page}`} target="_blank" rel="noreferrer">
                        {e.page}쪽
                      </a>
                    )}
                  </cite>
                )}
              </blockquote>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 고른 문헌의 상세: 관계 한 문장, 내 주장과의 관계와 원문 문장, 공통점, 차별점, 공백. */
export function Detail({
  c,
  projectId,
  onClose,
}: {
  readonly c: ComparisonView;
  readonly projectId: number;
  readonly onClose: () => void;
}) {
  const pdf = c.file === null ? null : appUrl(api.fileUrl(projectId, c.file));
  return (
    <article className="lm-detail" aria-labelledby="lm-detail-h">
      <button type="button" className="btn xs ghost lm-back" onClick={onClose}>
        <Back size={12} /> 목록
      </button>
      <h3 id="lm-detail-h" tabIndex={-1}>
        {c.referenceTitle}
      </h3>
      <p className="hint">{[authorsText(c.authors), c.venue, c.referenceYear].filter((x) => x !== null && x !== '').join(', ')}</p>
      <div className="chips">
        <span className="chip sm">{RELATION_LABELS[c.relation]}</span>
        {c.theme === null ? null : <span className="chip sm">{c.theme}</span>}
        <Overlap c={c} words />
        <Checked state={c.overlapCheck?.state ?? null} />
      </div>
      {c.overlapCheck?.state === 'DIFFERS' ? (
        <p className="hint">
          원문을 확인한 뒤 겹침이 바뀌었습니다({c.overlapCheck.original} → {c.overlap}). {c.overlapCheck.note}
        </p>
      ) : null}
      {isAlert(c) ? (
        <div className="callout warn">
          <span className="ic">
            <Warn size={14} />
          </span>
          <span>핵심 주장이 겹칠 수 있습니다. 원문을 직접 확인하세요.</span>
        </div>
      ) : null}
      {c.gist === null ? null : <p className="lm-gist">{c.gist}</p>}
      <EvidenceList c={c} pdf={pdf} projectId={projectId} />
      <Points title="공통점" items={c.similarities} />
      <Points title="차별점" items={c.differences} />
      <Points title="공백과 기회" items={c.opportunities}>
        {(t) => <ToExperiment idea={gapIdea(t, c.referenceTitle)} />}
      </Points>
      <div className="lm-acts">
        <AppLink href={`/literature?tab=library&ref=${c.referenceId}`} className="btn sm">
          <Book size={13} /> 서재에서 보기
        </AppLink>
        {pdf === null ? null : (
          <a className="btn sm" href={pdf} target="_blank" rel="noreferrer">
            <Doc size={13} /> PDF
          </a>
        )}
        {c.url === null ? null : (
          <a className="btn sm" href={c.url} target="_blank" rel="noreferrer noopener">
            <External size={13} /> 논문 페이지
          </a>
        )}
      </div>
      <p className="hint" title={fullTime(c.createdAt)}>
        {c.basis === 'ABSTRACT' ? 'PDF가 없어 초록만 보고 비교했습니다. PDF를 추가해 분석하면 원문으로 다시 비교할 수 있습니다. ' : ''}
        {ago(c.createdAt)} 비교
      </p>
    </article>
  );
}

/** 공백 한 줄 끝의 「실험으로」: 그 공백을 새 실험 창의 아이디어 칸에 미리 채워 연다(접수는 사람이 한다). */
export function ToExperiment({ idea }: { readonly idea: string }) {
  return (
    <AppLink href={newExperimentHref(idea)} className="to-exp" title="이 공백을 새 실험 창에 미리 채웁니다">
      <Flask size={11} /> 실험으로
    </AppLink>
  );
}
