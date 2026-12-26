import type { ApprovalView } from '@api/harness.ts';
import { SERVER_APPROVAL_KINDS } from '@api/harness.ts';
import { type Ask, type AskFact, STAGE_LABELS } from '@api/research.ts';
import type { ClaimCheckView } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { navigate } from '../../lib/router.ts';
import { AppLink, Empty, LongText, Skeleton } from '../../ui/bits.tsx';
import { toast } from '../../ui/toast.tsx';
import { type Decision, decisionsOf, nextDecision } from './decisions.ts';
import { GateBrief } from './GateDialog.tsx';
import { useApprovals, useClaimCheck } from './use-claims.ts';
import { useOverview } from './use-overview.ts';

const SAVED = '저장했습니다. 이 결정에 따라 이어서 진행합니다.';

/** 결정 하나를 정하는 화면(`/?decide=`): 질문, 추천과 이유, 근거 두세 개, 선택지마다 달라지는 것. 나머지는 「자세히」에 접는다. */
export function Decide({ projectId, id }: { readonly projectId: number; readonly id: string }) {
  const ov = useOverview(projectId);
  const check = useClaimCheck(projectId);
  const approvals = useApprovals(projectId);
  const error = ov.error ?? check.error ?? approvals.error;
  if (ov.data === null || check.data === null || approvals.data === null) {
    return <div className="wrap dc">{error === null ? <Skeleton lines={6} /> : <div className="callout err">{error}</div>}</div>;
  }
  const list = decisionsOf({
    stage: ov.data.project.stage,
    asks: check.data.asks,
    approvals: approvals.data,
    waiting: ov.data.waiting,
  });
  const open = list.filter((x) => x.key !== null);
  const at = open.findIndex((x) => x.key === id);
  const d = open[at];
  const next = nextDecision(list, id);
  const done = () => {
    toast(SAVED, 'ok');
    check.reload();
    approvals.reload();
    navigate(next?.href ?? '/', true);
  };
  return (
    <div className="wrap dc">
      <div className="dc-nav">
        <AppLink href="/" className="btn sm">
          현황으로
        </AppLink>
        <span className="sp" />
        {d === undefined ? null : (
          <span className="hint">
            {at + 1} / {open.length}
          </span>
        )}
        {next === null ? null : (
          <AppLink href={next.href} className="btn sm">
            다음 결정
          </AppLink>
        )}
      </div>
      {d === undefined || d.source === null ? (
        <Empty title="이미 정했거나 바뀐 결정입니다">
          <p>현황에서 지금 결정할 것을 확인하세요.</p>
        </Empty>
      ) : (
        <article className="card dc-card" key={id}>
          <span className="dc-tag">{STAGE_LABELS[d.stage]}</span>
          <h1>{d.question}</h1>
          {d.source.type === 'ask' ? (
            <AskBody projectId={projectId} ask={d.source.ask} names={check.data.items} onDone={done} />
          ) : (
            <ApprovalBody projectId={projectId} a={d.source.approval} onDone={done} />
          )}
        </article>
      )}
    </div>
  );
}

function AskBody({
  projectId,
  ask,
  names,
  onDone,
}: {
  readonly projectId: number;
  readonly ask: Ask;
  readonly names: ClaimCheckView['items'];
  readonly onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const answer = async (choice: number) => {
    setBusy(true);
    try {
      await api.answerAsk(projectId, ask.id, choice);
      onDone();
    } catch (e) {
      toast(errorText(e), 'err');
      setBusy(false);
    }
  };
  const widest = Math.max(1, ...ask.facts.map((f) => Math.abs(f.bar ?? 0)));
  return (
    <>
      <p className="dc-find">{ask.finding}</p>
      <p className="dc-rec">
        <b>{ask.recommend === null ? '추천 없음' : `추천: ${ask.options[ask.recommend]?.label}`}</b> {ask.why}
      </p>
      <h2>판단에 필요한 근거</h2>
      <ul className="dc-facts">
        {ask.facts.map((f) => (
          <Fact key={f.label} f={f} widest={widest} />
        ))}
      </ul>
      <h2>선택하면 달라지는 것</h2>
      <div className="dc-opts">
        {ask.options.map((o, i) => (
          <div key={o.label} className={`dc-opt${i === ask.recommend ? ' on' : ''}`}>
            <b>{o.label}</b>
            <p>{o.effect}</p>
            <button
              type="button"
              className={`btn${i === ask.recommend ? ' primary' : ''}`}
              disabled={busy}
              onClick={() => void answer(i)}
              aria-label={`${o.label} 선택`}
            >
              선택
            </button>
          </div>
        ))}
      </div>
      <details className="fold dc-more">
        <summary>자세히</summary>
        <div className="fold-body">
          {ask.claims.length === 0 ? null : (
            <div className="chips">
              {ask.claims.map((c) => {
                const name = names.find((i) => i.claim === c)?.name?.name;
                return (
                  <AppLink key={c} href={`/?view=map&claim=${encodeURIComponent(c)}`} className="chip sm">
                    {name === undefined ? c : `${name} (${c})`}
                  </AppLink>
                );
              })}
            </div>
          )}
          <p className="pre-wrap">{ask.detail}</p>
        </div>
      </details>
    </>
  );
}

/** 근거 하나. 크기를 견줄 수 있는 값이면 0 을 가운데 둔 막대로 보인다. 색은 방향이 아니라 값이 있다는 것만 뜻한다. */
function Fact({ f, widest }: { readonly f: AskFact; readonly widest: number }) {
  const width = f.bar === null ? 0 : Math.max(1, (Math.abs(f.bar) / widest) * 50);
  return (
    <li className={f.bar === null ? 'plain' : undefined}>
      <span>{f.label}</span>
      {f.bar === null ? null : (
        <span className="dc-bar" aria-hidden="true">
          <i style={f.bar < 0 ? { right: '50%', width: `${width}%` } : { left: '50%', width: `${width}%` }} />
        </span>
      )}
      <b>{f.value}</b>
      {f.note === null ? null : <small>{f.note}</small>}
    </li>
  );
}

/**
 * 사람 승인(R2, R7): 핵심 주장, 판정 기준, 규칙, 범위 변경처럼 에이전트가 정하지 못하는 것. 결정은 이 단추로만 한다(대화에서 한 말은
 * 승인이 아니다). 거절은 이유를 적을 칸을 먼저 연다.
 */
function ApprovalBody({ projectId, a, onDone }: { readonly projectId: number; readonly a: ApprovalView; readonly onDone: () => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = async (approved: boolean, choice: number | null = null) => {
    setBusy(true);
    try {
      await api.harness.decide(projectId, a.id, approved, approved ? '' : comment.trim(), choice);
      onDone();
    } catch (e) {
      toast(errorText(e), 'err');
      setBusy(false);
    }
  };
  const choosing = a.options.length > 0;
  // 서버가 올린 요청에 선택지가 있으면 그 안에서만 정한다
  const rejectable = !(choosing && SERVER_APPROVAL_KINDS.includes(a.kind));
  const options = choosing ? a.options : [{ label: '승인', effect: '제안대로 진행합니다.' }];
  return (
    <>
      {a.reason === '' ? null : <LongText text={a.reason} lines={3} className="dc-find" />}
      <div className="dc-meta">
        <span className="chip sm">{a.kindLabel}</span>
        {a.taskId === null ? null : <AppLink href={`/?task=${a.taskId}`}>작업 보기</AppLink>}
        <GateBrief projectId={projectId} a={a} />
      </div>
      {a.proposal === '' ? null : (
        <details className="fold dc-more" open={!choosing}>
          <summary>제안 내용</summary>
          <pre className="tm-code tm-appr-prop">{a.proposal}</pre>
        </details>
      )}
      <h2>선택하면 달라지는 것</h2>
      {rejecting ? (
        <div className="tm-appr-no">
          <label className="lb" htmlFor={`appr-no-${a.id}`}>
            거절 이유(선택)
          </label>
          <textarea
            id={`appr-no-${a.id}`}
            className="in"
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="이유를 적으면 에이전트가 반영합니다"
            autoFocus
          />
          <div className="row">
            <span className="sp" />
            <button type="button" className="btn sm" disabled={busy} onClick={() => setRejecting(false)}>
              취소
            </button>
            <button type="button" className="btn sm danger" disabled={busy} onClick={() => void decide(false)}>
              거절하기
            </button>
          </div>
        </div>
      ) : (
        <div className="dc-opts">
          {options.map((o, i) => (
            <div key={o.label} className="dc-opt">
              <b>{o.label}</b>
              <p>{o.effect}</p>
              <button
                type="button"
                className={`btn${choosing ? '' : ' primary'}`}
                disabled={busy}
                onClick={() => void decide(true, choosing ? i : null)}
                aria-label={choosing ? `${o.label} 선택` : undefined}
              >
                {choosing ? '선택' : '승인'}
              </button>
            </div>
          ))}
          {rejectable ? (
            <div className="dc-opt">
              <b>거절</b>
              <p>제안대로 하지 않습니다. 이유를 적으면 그 이유를 반영해 이어서 진행합니다.</p>
              <button type="button" className="btn" disabled={busy} onClick={() => setRejecting(true)}>
                거절
              </button>
            </div>
          ) : null}
        </div>
      )}
    </>
  );
}

/** 첫 화면의 「결정할 것」. 한 줄에 단계, 질문, 추천만 보이고 누르면 결정 화면이 열린다. */
export function DecisionList({ list }: { readonly list: readonly Decision[] }) {
  return (
    <ul className="dl">
      {list.map((d, i) => (
        <li key={d.href}>
          <span className="dc-tag">{STAGE_LABELS[d.stage]}</span>
          <div>
            <h3>{d.question}</h3>
            <p>
              {d.recommend === null ? null : <b>추천: {d.recommend}</b>} {d.note}
            </p>
          </div>
          <AppLink href={d.href} className={`btn${i === 0 ? ' primary' : ''}`}>
            {d.key === null ? '실험 보기' : '판단하기'}
          </AppLink>
        </li>
      ))}
    </ul>
  );
}
