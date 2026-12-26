import type { ApprovalView } from '@api/harness.ts';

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
