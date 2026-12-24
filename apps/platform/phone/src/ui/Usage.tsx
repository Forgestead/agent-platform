import type { DeviceOverview } from '@api/mobile.ts';

import { until } from '../lib/format.ts';

type Window = NonNullable<DeviceOverview['usage']>['windows'][number];
const NAMES: Readonly<Record<Window['id'], string>> = { '5h': '5시간', '7d': '7일' };

/** Claude 구독 사용률 하나(PC 의 계정 전체) */
export function Meter({ w }: { readonly w: Window }) {
  const percent = Math.min(100, Math.max(0, Math.round(w.percent)));
  return (
    <span className="meter">
      <span className="meter-top">
        {NAMES[w.id]} <b>{percent}%</b>
      </span>
      <span className="meter-bar" role="img" aria-label={`${NAMES[w.id]} ${percent}%`}>
        <i className={percent >= 90 ? 'high' : undefined} style={{ width: `${percent}%` }} />
      </span>
      {w.resetsAt !== null && <span className="muted">{until(w.resetsAt)} 초기화</span>}
    </span>
  );
}
