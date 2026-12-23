import type { OverviewView } from '@api/views.ts';

import { AppLink } from '../../ui/bits.tsx';
import { ChevronRight, ListCheck } from '../../ui/icons.tsx';
import { waitingItems } from './waiting.ts';

/**
 * 「내 차례」 띠(현황 맨 위): 사람이 해야 다음으로 넘어가는 것만 모아 보인다. 승인 대기 실험 N, 대기 후보 N, 분석 실패 N.
 * 있는 것만 보이고, 하나도 없으면 띠가 없다. 누르면 그곳으로 간다.
 */
export function WaitingBand({ waiting }: { readonly waiting: OverviewView['waiting'] }) {
  const items = waitingItems(waiting);
  if (items.length === 0) {
    return null;
  }
  return (
    <section className="myturn" aria-label="확인할 일">
      <span className="myturn-l">
        <ListCheck size={14} /> 확인할 일
      </span>
      <ul className="myturn-list">
        {items.map((i) => (
          <li key={i.key}>
            <AppLink href={i.href} className={`myturn-item k-${i.key}`} title={i.hint}>
              <span>{i.label}</span>
              <b>{i.count}</b>
              <ChevronRight size={12} />
            </AppLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
