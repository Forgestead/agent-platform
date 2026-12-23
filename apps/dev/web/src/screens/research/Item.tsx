import type { ResearchOverview } from '@api/lists.ts';
import type { ResearchJobView } from '@api/research.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { memo, type ReactNode } from 'react';

import { useNow } from '../../lib/awake.tsx';
import { dur, fmt, kfmt } from '../../lib/format.ts';
import { mdCached } from './md.ts';
import { isActive, STATE_KO, VERIFY } from './view.ts';

/** 진행 중 아이콘(픽셀 Claude) */
export function ClaudeIcon() {
  return (
    <svg viewBox="0 0 44 44" aria-hidden="true" shapeRendering="crispEdges">
      <rect x="10" y="4" width="24" height="4" fill="currentColor" />
      <rect x="8" y="8" width="28" height="24" fill="currentColor" />
      <rect x="10" y="32" width="24" height="4" fill="currentColor" />
      <rect x="4" y="16" width="4" height="10" fill="currentColor" />
      <rect x="36" y="16" width="4" height="10" fill="currentColor" />
      <rect x="12" y="36" width="7" height="6" fill="currentColor" />
      <rect x="25" y="36" width="7" height="6" fill="currentColor" />
      <rect x="8" y="8" width="28" height="6" fill="#fff" opacity=".12" />
      <rect x="15" y="14" width="5" height="9" fill="#1b1b1f" />
      <rect x="24" y="14" width="5" height="9" fill="#1b1b1f" />
      <rect x="16" y="15" width="2" height="2" fill="#fff" opacity=".85" />
      <rect x="25" y="15" width="2" height="2" fill="#fff" opacity=".85" />
    </svg>
  );
}

const HTTP_URL = /^https?:\/\//;

/** 항목의 버튼이 부르는 것(그릴 때마다 바뀌지 않는 함수 — 바뀐 항목만 다시 그리게) */
export interface ItemHandlers {
  toggleVerify(id: number): void;
  register(j: ResearchJobView): void;
  draft(id: number): void;
  workspace(j: ResearchJobView): void;
  copy(j: ResearchJobView): void;
}

/** 지금 이 스레드를 돌리는 모델(또는 대기열 안내) */
export function Runner({
  rootId,
  last,
  overview,
}: {
  readonly rootId: number;
  readonly last: ResearchJobView;
  readonly overview: ResearchOverview | null;
}) {
  const r = overview?.running;
  const mine = r !== undefined && r.rootId === rootId;
  const now = useNow(1000, mine);
  if (mine) {
    return (
      <div className={`runner m-${r.model}`} id="runner">
        <div className="av">
          <ClaudeIcon />
        </div>
        <div>
          <div className="nm">
            {r.model}
            <small>{r.effort}</small>
          </div>
          <div className="sub">
            #{r.id} 소스 조사 중 · {dur(now - r.startedAt)}
          </div>
        </div>
      </div>
    );
  }
  if (last.state === 'NEW') {
    return (
      <div className="runner" id="runner">
        <div className="av" style={{ opacity: 0.5 }}>
          <ClaudeIcon />
        </div>
        <div>
          <div className="nm" style={{ textTransform: 'none' }}>
            대기열
          </div>
          <div className="sub">{overview?.limited ? '사용량 한도 — 리셋 뒤 자동 시작' : '앞선 질의가 끝나면 시작합니다'}</div>
        </div>
      </div>
    );
  }
  return null;
}

/** 진행 중인 항목의 걸린 시간 */
function Elapsed({ since }: { readonly since: string | null }) {
  const now = useNow(1000, since !== null);
  return (
    <span className="el" style={{ marginLeft: 'auto', color: 'var(--muted)', fontFamily: 'var(--mono)', fontSize: 12 }}>
      {since !== null ? dur(now - new Date(since).getTime()) : ''}
    </span>
  );
}

/** 질문 하나와 그 답(완료: 문서 · 진행 중: 기다림 · 그 밖: 실패 사유). 다시 그릴 때 바뀐 항목만 그린다. */
export const Item = memo(function Item({
  j,
  index,
  isLast,
  verifyShown,
  issuedUrl,
  h,
}: {
  readonly j: ResearchJobView;
  readonly index: number;
  readonly isLast: boolean;
  readonly verifyShown: boolean;
  /** 이 초안으로 등록한 이슈 주소(이 브라우저의 기록) */
  readonly issuedUrl: string | undefined;
  readonly h: ItemHandlers;
}) {
  const v = j.verifyState ? VERIFY[j.verifyState] : undefined;
  const registered = issuedUrl !== undefined && HTTP_URL.test(issuedUrl);
  let buttons: ReactNode = null;
  if (j.kind === 'issue') {
    buttons = (
      <>
        {registered ? (
          <a className="btn sm" href={issuedUrl} target="_blank" rel="noopener" title="이 초안으로 등록한 이슈 열기">
            등록됨 ↗
          </a>
        ) : null}
        <button
          type="button"
          className={`btn sm ${registered ? '' : 'primary'}`}
          onClick={() => h.register(j)}
          title="이 초안을 GitHub 이슈로 등록합니다(등록 전에 고칠 수 있음)"
        >
          이슈로 등록
        </button>
      </>
    );
  } else if (isLast) {
    buttons = (
      <button
        type="button"
        className="btn sm"
        onClick={() => h.draft(j.id)}
        title="같은 세션에 이어서, 지금까지 조사한 내용을 이슈 본문 형식으로 다시 씁니다"
      >
        이슈 초안으로
      </button>
    );
  }
  let answer: ReactNode;
  if (j.state === 'DONE') {
    answer = (
      <div className="abox">
        <div className="bar">
          <span>
            ✦ {j.model ?? ''} / {j.effort ?? ''} · {j.turns}턴 · {dur(j.elapsedMs)} · ↑{kfmt(j.inputTokens)} ↓{kfmt(j.outputTokens)}
          </span>
          <span className="sp" />
          {v !== undefined ? (
            <button
              type="button"
              className={`badge ${v[0]}`}
              style={{ cursor: 'pointer' }}
              title={`${v[2]} — 눌러서 검증 내역 보기`}
              onClick={() => h.toggleVerify(j.id)}
            >
              {v[1]}
            </button>
          ) : j.verify ? null : (
            <span className="badge gray" title="이 질문은 2차 검증 없이 작성되었습니다">
              검증 안 함
            </span>
          )}
          {buttons}
          <button
            type="button"
            className="btn sm"
            onClick={() => h.workspace(j)}
            title="이 결과를 작업 공간의 입력칸에 넣습니다 — 작업 공간을 고르고 할 일을 덧붙여 보내면 그 폴더에서 바로 작업합니다"
          >
            작업 공간으로
          </button>
          <button type="button" className="btn sm" onClick={() => h.copy(j)} title="마크다운 원문 복사">
            복사
          </button>
          <a className="btn sm" href={appUrl(`/api/research/${j.id}/download`)} title={`research-${j.id}.md 내려받기`}>
            .md
          </a>
        </div>
        {j.verifyMd ? (
          <div
            className="vrep md"
            id={`vr-${j.id}`}
            style={verifyShown ? undefined : { display: 'none' }}
            // 머리글은 고정 글, 본문은 mdCached(모든 글을 이스케이프한다)
            dangerouslySetInnerHTML={{ __html: `<div class="vh">2차 검증 내역 — 독립 검증자 보고</div>${mdCached(j.verifyMd)}` }}
          />
        ) : null}
        <div className="doc md" id={`doc-${j.id}`} dangerouslySetInnerHTML={{ __html: mdCached(j.resultMd ?? '') }} />
      </div>
    );
  } else if (isActive(j.state)) {
    answer = (
      <div className="abox">
        <div className="wait">
          <span className={`m-${j.model ?? ''}`} style={{ width: 28, height: 28, display: 'inline-block' }}>
            <ClaudeIcon />
          </span>
          <span>
            {j.state === 'NEW' ? '대기열에서 차례를 기다리는 중' : '소스를 훑어 문서를 작성하는 중'}
            <span className="dots">
              <i />
              <i />
              <i />
            </span>
          </span>
          <Elapsed since={j.startedAt} />
        </div>
      </div>
    );
  } else {
    answer = (
      <div className="callout err errbox">
        <b>{STATE_KO[j.state] ?? j.state}</b>
        {j.lastError ? `\n${j.lastError}` : ''}
      </div>
    );
  }
  const names = (j.attachments ?? '').split(',').filter(Boolean);
  return (
    <div className="qa" id={`qa-${j.id}`}>
      <div className="qbox">
        <div className="who">{index === 0 ? 'Q' : `Q${index + 1}`}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="qt">{j.question}</div>
          {names.length > 0 ? (
            <div className="qatt">
              {names.map((n) => {
                const src = `/api/research/${j.id}/attach/${encodeURIComponent(n)}`;
                return (
                  <a key={n} href={appUrl(src)} target="_blank" rel="noopener" title="첨부 이미지 — 눌러서 크게 보기">
                    <img loading="lazy" src={appUrl(src)} alt="첨부 이미지" />
                  </a>
                );
              })}
            </div>
          ) : null}
          <div className="meta">
            <span>#{j.id}</span>
            {j.kind === 'issue' ? <span>이슈 초안</span> : null}
            <span>{fmt(j.createdAt)}</span>
          </div>
        </div>
      </div>
      {answer}
    </div>
  );
});
