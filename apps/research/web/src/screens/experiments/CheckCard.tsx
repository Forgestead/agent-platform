import type { ExperimentView } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago, metricValue } from '../../lib/format.ts';
import { app } from '../../lib/store.ts';
import { LongText, VerdictBadge } from '../../ui/bits.tsx';
import { Check, Refresh } from '../../ui/icons.tsx';
import { CheckBadge } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';
import { mineCheckNote } from './rows.ts';

/** 독립 검증 카드: 실행한 에이전트와 다른 에이전트가 결론을 보지 않고 다시 계산한 값을 기록된 값과 나란히 보인다. */
export function CheckCard({ e, blocked }: { readonly e: ExperimentView; readonly blocked: string | null }) {
  const [busy, setBusy] = useState(false);
  if (e.check === null) {
    return null;
  }
  const again = async () => {
    setBusy(true);
    try {
      await api.experiments.verify(e.id);
      void app.loadActive();
    } catch (err) {
      toast(errorText(err), 'err');
    } finally {
      setBusy(false);
    }
  };
  const c = e.checked;
  const running = c?.state === 'PENDING';
  return (
    <section className="card" aria-labelledby="ed-check-h">
      <h2 className="card-h" id="ed-check-h">
        <span className="ic">
          <Check size={14} />
        </span>
        독립 검증
        <span className="sp" />
        <CheckBadge {...e.check} spin />
      </h2>
      <p className="muted">{mineCheckNote(e)}</p>
      {c === null || running || c.metrics.length === 0 ? null : (
        <div className="tscroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>지표</th>
                <th className="num">기록</th>
                <th className="num">검증</th>
                <th>계산한 방법</th>
              </tr>
            </thead>
            <tbody>
              {c.metrics.map((m) => (
                <tr key={m.name}>
                  <td>{m.name}</td>
                  <td className="num">{metricValue(m.theirs)}</td>
                  <td className="num">
                    <b>{m.mine === null ? '계산 못 함' : metricValue(m.mine)}</b>
                  </td>
                  <td>{m.how}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {c?.state === 'DONE' && c.verdict !== null ? (
        <p>
          검증한 에이전트의 판정 <VerdictBadge verdict={c.verdict} />
        </p>
      ) : null}
      {c === null || c.note === '' ? null : <LongText text={c.note} md />}
      {running ? null : (
        <div className="row">
          {c === null ? null : <span className="muted">{ago(c.at)}</span>}
          <span className="sp" />
          <button
            type="button"
            className="btn sm"
            onClick={() => void again()}
            disabled={busy || blocked !== null}
            title={blocked ?? undefined}
          >
            <Refresh size={13} /> {c === null ? '검증하기' : '다시 검증하기'}
          </button>
        </div>
      )}
    </section>
  );
}
