import type { ApprovalView } from '@api/harness.ts';
import type { OverviewView } from '@api/views.ts';

import { AppLink } from '../../ui/bits.tsx';
import { ListCheck } from '../../ui/icons.tsx';
import { ApprovalRow } from './Approvals.tsx';
import { waitingItems } from './waiting.ts';

/**
 * 「확인할 일」(현황): 사람이 해야 다음으로 넘어가는 것만 모은다. 승인 요청은 이 자리에서 정하고,
 * 승인 대기 실험, 대기 후보, 분석 실패는 그곳으로 가는 링크다(링크뿐이면 한 줄). 하나도 없으면 카드가 없다.
 */
export function WaitingCard({
  projectId,
  waiting,
  approvals,
  onDecided,
}: {
  readonly projectId: number;
  readonly waiting: OverviewView['waiting'];
  readonly approvals: readonly ApprovalView[];
  readonly onDecided: () => void;
}) {
  const pending = approvals.filter((a) => a.state === 'PENDING');
  const items = waitingItems(waiting);
  if (items.length === 0 && pending.length === 0) {
    return null;
  }
  return (
    <section className={`card todo-now${pending.length === 0 ? ' line' : ''}`} aria-labelledby="ov-wait-h">
      <h2 className="card-h" id="ov-wait-h">
        <span className="ic">
          <ListCheck size={14} />
        </span>
        확인할 일<span className="n">{pending.length + items.reduce((n, i) => n + i.count, 0)}</span>
      </h2>
      {pending.map((a) => (
        <ApprovalRow key={a.id} projectId={projectId} a={a} onDone={onDecided} />
      ))}
      {items.length === 0 ? null : (
        <ul className="todo-now-links">
          {items.map((i) => (
            <li key={i.key}>
              <AppLink href={i.href} title={i.hint}>
                {i.label}
              </AppLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
