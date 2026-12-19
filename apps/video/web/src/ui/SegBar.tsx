import type { ReactNode } from 'react';

import { seconds } from '../lib/format.ts';
import { tipHandlers } from './tip.tsx';

/** 차트 범주 색(순서 고정, `video.css` 의 --series-1..8). 8개를 넘으면 새 색을 만들지 않고 한 색으로 둔다(틈이 조각을 나눈다). */
export const SERIES_COUNT = 8;
export function seriesColor(index: number, count: number): string {
  return count > SERIES_COUNT ? 'var(--series-1)' : `var(--series-${(index % SERIES_COUNT) + 1})`;
}

export interface Part {
  readonly key: string;
  readonly value: number;
  readonly color: string;
  /** 떠 있는 설명과 읽기 도구용 이름. */
  readonly label: string;
  readonly tip: ReactNode;
}

/**
 * 얇은 나눔 막대(dataviz: 이름과 값은 아래 목록이 맡는 「목록 위의 얇은 막대」). 조각 너비는 값에 비례, 조각 사이 2px 틈.
 * `scale` 이 합계보다 크면 남는 몫을 빈 칸(트랙)으로 그린다(목표 길이에 못 미침). 조각마다 마우스·초점 설명.
 */
export function SegBar(props: {
  readonly parts: readonly Part[];
  readonly scale?: number;
  readonly label: string;
  readonly axis?: ReactNode;
}) {
  const total = props.parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  const scale = Math.max(props.scale ?? total, total, 0.0001);
  const rest = scale - total;
  return (
    <div className="seg-wrap">
      <div
        className="seg-bar"
        role="img"
        aria-label={`${props.label}: ${props.parts.map((p) => `${p.label} ${seconds(p.value)}`).join(', ')}`}
      >
        {props.parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <i
              key={p.key}
              tabIndex={0}
              aria-label={p.label}
              style={{ flexGrow: p.value, flexBasis: 0, background: p.color }}
              {...tipHandlers(p.tip)}
            />
          ))}
        {rest > scale * 0.005 && <i className="rest" style={{ flexGrow: rest, flexBasis: 0 }} title={`남는 ${seconds(rest)}`} />}
      </div>
      {props.axis !== undefined && <div className="axis">{props.axis}</div>}
    </div>
  );
}
