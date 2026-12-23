import { appUrl } from '@forgestead/contract/base.ts';

import type { BatteryView } from './status.ts';

/**
 * Claude 사용량(5시간 한도의 남은 비율). 누르면 사용량을 자세히 보는 화면(`detail`)으로 간다.
 * 그런 화면이 없으면 글만 보인다.
 */
export function Battery({ view, detail }: { readonly view: BatteryView; readonly detail?: string }) {
  const href = detail === undefined ? undefined : appUrl(detail);
  const label = view.title.replaceAll('\n', ', ');
  const body = (
    <>
      <span className="bat" aria-hidden="true">
        <i style={{ width: `${view.width}%` }} />
      </span>
      <span className="lbl" aria-hidden="true">
        {view.label}
      </span>
    </>
  );
  const common = { id: 'usageBattery', className: `battery ${view.cls}`, title: view.title, 'aria-label': label };
  return href === undefined ? (
    <span role="img" {...common}>
      {body}
    </span>
  ) : (
    <a href={href} {...common}>
      {body}
    </a>
  );
}
