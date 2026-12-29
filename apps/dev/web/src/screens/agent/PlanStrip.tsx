import type { PlanView } from '@api/plan.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import { issueBadge } from './view-plan.ts';

/** 계획에서 시작한 작업의 이슈 카드 줄. 시작한 이슈를 누르면 그 이슈로 옮긴다. */
export function PlanStrip({
  plan,
  sessionId,
  onSession,
}: {
  readonly plan: PlanView;
  readonly sessionId: number;
  readonly onSession: (id: number) => void;
}) {
  const stopped = plan.state === 'PAUSED' || plan.note !== null;
  return (
    <>
      <ol className="pstrip" id="planStrip" aria-label="이 작업의 이슈">
        {plan.issues.map((i, n) => {
          const [cls, label] = issueBadge(i);
          const session = i.session;
          return (
            <li key={i.id}>
              <button
                type="button"
                className={`pcard ${session?.id === sessionId ? 'on' : ''}`}
                aria-current={session?.id === sessionId ? 'true' : undefined}
                disabled={session === null}
                title={i.title}
                onClick={() => session !== null && onSession(session.id)}
              >
                <span className="t">
                  {n + 1}. {i.title}
                </span>
                <span className={`badge ${cls}`}>{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {stopped || plan.waiting !== null ? (
        <div className={`callout ${stopped ? 'warn' : 'info'}`} id="planNote">
          <span>
            {plan.note ?? (plan.state === 'PAUSED' ? '계획을 일시정지했습니다.' : `다음 이슈를 시작하지 않고 기다립니다. ${plan.waiting}`)}{' '}
            <a href={appUrl(`/agent#p=${plan.id}`)}>목표와 계획 보기</a>
          </span>
        </div>
      ) : null}
    </>
  );
}
