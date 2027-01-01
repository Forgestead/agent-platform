import { type Accent } from '@forgestead/contract/manifest.ts';

import { PLAIN_ICON } from '../lib/overview.ts';
import { Icon, tint } from './bits.tsx';

/** 설치할 플랫폼과 창의 바탕에 까는 얇은 원 */
const RINGS = [44, 72, 102, 134];

/** 플랫폼의 아이콘. 에이전트의 둥근 것과 구분되게 모서리가 둥근 네모다. */
export function Tile({
  p,
  size,
}: {
  readonly p: { readonly icon: string | null; readonly accent: Accent | null };
  readonly size: 's' | 'm' | 'l' | 'xl';
}) {
  return (
    <span className={`tile mod size-${size}`} style={tint(p)} aria-hidden="true">
      <Icon d={p.icon ?? PLAIN_ICON} size={{ s: 15, m: 24, l: 28, xl: 40 }[size]} />
    </span>
  );
}

export function Rings() {
  return (
    <svg className="rings" viewBox="-140 -140 280 280" width="280" height="280" aria-hidden="true">
      {RINGS.map((r) => (
        <circle key={r} r={r} />
      ))}
    </svg>
  );
}
