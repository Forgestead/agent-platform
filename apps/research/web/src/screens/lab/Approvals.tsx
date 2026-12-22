import type { ApprovalView } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { LongText } from '../../ui/bits.tsx';
import { Check, X } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';

/**
 * 사람 승인(R2, R7): 핵심 주장, 판정 기준, 규칙, 에이전트 지침, 범위 변경, 보호 파일 변경, 큰 결정.
 * 결정은 이 화면에서만 한다(에이전트의 말은 승인이 아니다). 기다리는 것만 펼치고, 끝난 것은 접어 둔다.
 */
export function Approvals({ projectId }: { readonly projectId: number }) {
  const res = useResource(`h-approvals:${projectId}`, (signal) => api.harness.approvals(projectId, signal), {
    projectId,
    kinds: ['h-approval'],
  });
  const all = res.data ?? [];
  const pending = all.filter((a) => a.state === 'PENDING');
  const done = all.filter((a) => a.state !== 'PENDING').slice(0, 20);
  const [showDone, setShowDone] = useState(false);
  if (all.length === 0) {
    return null;
  }
  return (
    <section className="lab-appr" aria-label="승인 요청">
      {pending.map((a) => (
        <PendingCard key={a.id} projectId={projectId} a={a} onDone={res.reload} />
      ))}
      {done.length > 0 ? (
        <button type="button" className="more-btn" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
          지난 결정 {done.length}건 {showDone ? '접기' : '보기'}
        </button>
      ) : null}
      {showDone ? (
        <ul className="lab-appr-done">
          {done.map((a) => (
            <li key={a.id}>
              <span className={`badge ${a.state === 'APPROVED' ? 'ok' : 'err'}`}>{a.state === 'APPROVED' ? '승인' : '거절'}</span>{' '}
              <span className="muted">[{a.kindLabel}]</span> {a.title}
              {a.comment ? <span className="muted"> : {a.comment}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function PendingCard({ projectId, a, onDone }: { readonly projectId: number; readonly a: ApprovalView; readonly onDone: () => void }) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = async (approved: boolean) => {
    setBusy(true);
    try {
      await api.harness.decide(projectId, a.id, approved, comment.trim());
      toast(approved ? '승인했습니다. Manager 가 이어서 진행합니다.' : '거절했습니다. Manager 에게 이유를 전합니다.', 'ok');
      onDone();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="lab-appr-card">
      <div className="lab-appr-h">
        <span className="badge wait">승인 필요</span>
        <span className="chip">{a.kindLabel}</span>
        {a.taskId === null ? null : <span className="muted">작업 #{a.taskId}</span>}
        <span className="sp" />
        <span className="muted">{ago(a.createdAt)}</span>
      </div>
      <h3 className="lab-appr-t">{a.title}</h3>
      {a.reason ? <LongText text={a.reason} /> : null}
      {a.proposal ? (
        <details className="lab-appr-prop">
          <summary>제안 내용</summary>
          <pre className="lab-code">{a.proposal}</pre>
        </details>
      ) : null}
      <textarea
        className="in"
        rows={2}
        placeholder="의견(선택). 거절할 때 이유를 적으면 Manager 가 반영합니다."
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <div className="row">
        <span className="sp" />
        <button type="button" className="btn sm" disabled={busy} onClick={() => void decide(false)}>
          <X size={13} /> 거절
        </button>
        <button type="button" className="btn sm primary" disabled={busy} onClick={() => void decide(true)}>
          <Check size={13} /> 승인
        </button>
      </div>
    </article>
  );
}
