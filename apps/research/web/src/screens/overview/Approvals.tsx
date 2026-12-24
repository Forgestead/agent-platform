import { type ApprovalView, SERVER_APPROVAL_KINDS } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { AppLink, LongText } from '../../ui/bits.tsx';
import { toast } from '../../ui/toast.tsx';
import { GateBrief } from './GateDialog.tsx';

/**
 * 사람 승인(R2, R7) 하나: 핵심 주장, 판정 기준, 규칙, 에이전트 지침, 범위 변경, 보호 파일 변경, 큰 결정.
 * 선택지가 있으면 하나를 골라 정한다. 결정은 이 단추로만 한다(에이전트의 말도, 대화에서 한 말도 승인이 아니다). 거절은 이유를 적을 칸을 먼저 연다.
 */
export function ApprovalRow({
  projectId,
  a,
  onDone,
}: {
  readonly projectId: number;
  readonly a: ApprovalView;
  readonly onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<number | null>(null);
  const choosing = a.options.length > 0;
  const decide = async (approved: boolean) => {
    setBusy(true);
    try {
      await api.harness.decide(projectId, a.id, approved, approved ? '' : comment.trim(), approved ? choice : null);
      toast(approved ? '저장했습니다. 이 결정에 따라 이어서 진행합니다.' : '거절했습니다. 이유를 반영해 이어서 진행합니다.', 'ok');
      onDone();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="tm-appr" aria-label={`승인 요청: ${a.title}`}>
      <div className="tm-appr-m">
        <h3>
          <span className="chip sm">{a.kindLabel}</span> {a.title}
        </h3>
        {a.reason ? <LongText text={a.reason} lines={3} className="tm-appr-why" /> : null}
        <div className="tm-appr-meta">
          <span>{ago(a.createdAt)}</span>
          {a.taskId === null ? null : <AppLink href={`/?task=${a.taskId}`}>작업 보기</AppLink>}
          <GateBrief projectId={projectId} a={a} />
        </div>
      </div>
      {rejecting ? null : (
        <div className="tm-appr-b">
          {a.proposal ? (
            <button type="button" className="btn sm" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? '제안 접기' : '제안 보기'}
            </button>
          ) : null}
          {SERVER_APPROVAL_KINDS.includes(a.kind) && choosing ? null : (
            <button type="button" className="btn sm" disabled={busy} onClick={() => setRejecting(true)}>
              거절
            </button>
          )}
          <button
            type="button"
            className="btn sm primary"
            disabled={busy || (choosing && choice === null)}
            onClick={() => void decide(true)}
          >
            {choosing ? '결정' : '승인'}
          </button>
        </div>
      )}
      {choosing && !rejecting ? (
        <fieldset className="tm-opts">
          <legend className="sr-only">선택지</legend>
          {a.options.map((o, i) => (
            <label key={o.label}>
              <input type="radio" name={`appr-${a.id}`} checked={choice === i} onChange={() => setChoice(i)} />
              <span>
                <b>{o.label}</b>
                <span className="muted">{o.effect}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {open && a.proposal ? <pre className="tm-code tm-appr-prop">{a.proposal}</pre> : null}
      {rejecting ? (
        <div className="tm-appr-no">
          <label className="lb" htmlFor={`appr-no-${a.id}`}>
            거절 이유(선택)
          </label>
          <textarea
            id={`appr-no-${a.id}`}
            className="in"
            rows={2}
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
      ) : null}
    </article>
  );
}

/** 지난 승인과 거절(최근 20건). 접어 둔다. */
export function PastDecisions({ approvals }: { readonly approvals: readonly ApprovalView[] }) {
  const done = approvals.filter((a) => a.state !== 'PENDING').slice(0, 20);
  if (done.length === 0) {
    return null;
  }
  return (
    <details className="fold tm-past">
      <summary>지난 승인과 거절 {done.length}건</summary>
      <ul className="fold-body tm-past-l">
        {done.map((a) => (
          <li key={a.id}>
            <b>{a.state === 'APPROVED' ? '승인' : '거절'}</b> <span className="muted">{a.kindLabel}</span> {a.title}
            {a.choice === null ? null : <span className="muted"> ({a.options[a.choice]?.label})</span>}
            {a.comment ? <span className="muted"> ({a.comment})</span> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
