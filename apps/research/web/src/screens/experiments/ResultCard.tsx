import { type Verdict, VERDICT_LABELS, VERDICTS } from '@api/research.ts';
import type { ExperimentView } from '@api/views.ts';
import { mdLite } from '@forgestead/ui/md-lite.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { VerdictBadge } from '../../ui/bits.tsx';
import { Check } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';

/**
 * 결론 카드: 가설 판정(예상대로, 예상과 다름, 불확실)과 결론. 판정은 실행 성공과 따로이고, 끝난 실험이면 사람이 고칠 수 있다
 * (고치면 서버가 result.md 도 다시 쓴다).
 */
export function ResultCard({ e }: { readonly e: ExperimentView }) {
  const [busy, setBusy] = useState(false);
  const finished = e.status === 'DONE' || e.status === 'FAILED';

  const change = async (verdict: Verdict) => {
    if (verdict === e.verdict) {
      return;
    }
    setBusy(true);
    try {
      await api.experiments.verdict(e.id, verdict);
      toast(`가설 판정을 수정했습니다: ${VERDICT_LABELS[verdict]}`, 'ok');
    } catch (err) {
      toast(errorText(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-labelledby="ed-con-h">
      <h2 className="card-h" id="ed-con-h">
        <span className="ic">
          <Check size={14} />
        </span>
        결론
        <span className="sp" />
        {e.verdict === null ? null : <VerdictBadge verdict={e.verdict} by={e.verdictBy} />}
      </h2>
      <p className="ed-hyp">
        <span className="muted">가설</span> {e.hypothesis}
      </p>
      {e.conclusion === null || e.conclusion.trim() === '' ? (
        <div className="hint">{finished ? '결론이 남지 않았습니다.' : '실행이 끝나면 Claude가 결론을 남깁니다.'}</div>
      ) : (
        <div className={`md conclusion ${e.status === 'FAILED' ? 'bad' : ''}`} dangerouslySetInnerHTML={{ __html: mdLite(e.conclusion) }} />
      )}
      {finished ? (
        <div className="verdict-pick" role="group" aria-label="가설 판정 수정">
          <span className="muted">가설 판정</span>
          {VERDICTS.map((v) => (
            <button
              key={v}
              type="button"
              className={`btn xs${v === e.verdict ? ' on' : ' ghost'}`}
              aria-pressed={v === e.verdict}
              disabled={busy}
              onClick={() => void change(v)}
            >
              {VERDICT_LABELS[v]}
            </button>
          ))}
          {e.verdictBy === 'USER' ? <span className="muted">직접 수정함</span> : null}
        </div>
      ) : null}
    </section>
  );
}
