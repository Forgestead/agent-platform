import type { ExperimentView } from '@api/views.ts';

import { AppLink } from '../../ui/bits.tsx';
import { Doc } from '../../ui/icons.tsx';

/** 실험 계획 카드: 가설, 단계, 돌릴 명령, 볼 지표, 예상 시간. */
export function PlanCard({ e }: { readonly e: ExperimentView }) {
  return (
    <section className="card" aria-labelledby="ed-plan-h">
      <h2 className="card-h" id="ed-plan-h">
        <span className="ic">
          <Doc size={14} />
        </span>
        계획
      </h2>
      <div className="plan">
        <div className="plan-hyp">
          <span className="plan-l">가설</span>
          <p>{e.hypothesis}</p>
        </div>
        <div className="plan-sec">
          <span className="plan-l">단계</span>
          <ol>
            {e.plan.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </div>
        <div className="plan-sec">
          <span className="plan-l">실행할 명령</span>
          {e.plan.commands.length === 0 ? (
            <span className="muted">–</span>
          ) : (
            <pre className="term plan-cmds">{e.plan.commands.join('\n')}</pre>
          )}
        </div>
        {e.papers.length === 0 ? null : (
          <div className="plan-sec">
            <span className="plan-l">참고한 논문</span>
            <ul className="plan-refs">
              {e.papers.map((p) => (
                <li key={p.referenceId}>
                  <AppLink href={`/literature?tab=compare&ref=${p.referenceId}`}>{p.title}</AppLink>
                  <span className="muted"> {p.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="plan-row">
          <div className="plan-sec">
            <span className="plan-l">볼 지표</span>
            <div className="chips">
              {e.plan.metrics.map((m) => (
                <span key={m} className="chip sm">
                  {m}
                </span>
              ))}
            </div>
          </div>
          <div className="plan-sec">
            <span className="plan-l">예상 시간</span>
            <b>{e.plan.estimatedMinutes}분</b>
          </div>
        </div>
      </div>
    </section>
  );
}
