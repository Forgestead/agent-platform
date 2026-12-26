import { AUDIT_EVERY_DAYS, type AuditView } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import type { ClaimNames } from '../../lib/claim-names.ts';
import { ago } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { AppLink } from '../../ui/bits.tsx';
import { ClaimTag } from '../../ui/claims.tsx';
import { toast } from '../../ui/toast.tsx';
import { useClaimNames } from './use-claims.ts';

/** 「진행 점검」(자동 진행 카드 안): 핵심 주장을 향해 가고 있는지. 숫자는 서버가 세고, 의견은 진행하지 않는 에이전트가 적는다. */
export function AuditFold({ projectId }: { readonly projectId: number }) {
  const res = useResource(`h-audits:${projectId}`, (signal) => api.harness.audits(projectId, signal), { projectId, kinds: ['h-audit'] });
  const names = useClaimNames(projectId);
  const [busy, setBusy] = useState(false);
  const last = res.data?.[0];
  const start = async () => {
    setBusy(true);
    try {
      await api.harness.audit(projectId);
      res.reload();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  if (res.data === null) {
    return null;
  }
  const running = last?.state === 'RUNNING';
  return (
    <details className="fold">
      <summary>
        진행 점검
        <span className="muted">{last === undefined ? '' : running ? ' 점검 중' : ` ${ago(last.endedAt ?? last.createdAt)}`}</span>
      </summary>
      <div className="fold-body au">
        {last === undefined ? (
          <p className="tm-note">
            자동으로 진행하는 동안 {AUDIT_EVERY_DAYS}일마다, 진행을 맡지 않은 에이전트가 연구가 핵심 주장을 향해 가고 있는지 점검합니다.
          </p>
        ) : (
          <Result a={last} names={names} />
        )}
        <button type="button" className="btn sm" disabled={busy || running} onClick={() => void start()}>
          {running ? <span className="spin" aria-hidden="true" /> : null}
          {running ? '점검 중' : '지금 점검'}
        </button>
      </div>
    </details>
  );
}

function Result({ a, names }: { readonly a: AuditView; readonly names: ClaimNames }) {
  const f = a.facts;
  return (
    <>
      {a.state === 'FAILED' ? <p className="form-err">점검을 끝내지 못했습니다. 다시 점검할 수 있습니다.</p> : null}
      {a.summary === '' ? null : <p>{a.summary}</p>}
      <p className="tm-note">
        {f.days}일 동안 {f.rounds}번 진행해 {f.progressed}번 진전이 있었습니다.
      </p>
      <ul className="au-share" aria-label="주장마다 한 작업의 비율">
        {f.claims.map((c) => (
          <li key={c.id}>
            <ClaimTag names={names} id={c.id} />
            <span className="au-bar" title={c.title}>
              <span style={{ width: `${Math.min(100, c.share)}%` }} />
            </span>
            <span className="au-n">
              작업 {c.tasks}건, 실험 {c.runs}번
            </span>
          </li>
        ))}
      </ul>
      {f.stray.length === 0 ? null : (
        <p className="tm-note">
          하위 주장과 이어지지 않은 작업:{' '}
          {f.stray.map((t) => (
            <AppLink key={t.id} href={`/?task=${t.id}`}>
              {t.title}{' '}
            </AppLink>
          ))}
        </p>
      )}
      {a.concerns.map((c, i) => (
        <div key={i} className="au-c">
          <ClaimTag names={names} id={c.claim} /> {c.observed}
          <div className="muted">제안: {c.suggestion}</div>
        </div>
      ))}
    </>
  );
}
