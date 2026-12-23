import type { SeriesLine } from '@api/harness.ts';
import { useLayoutEffect, useRef, useState } from 'react';

import { tickText } from '../../charts/scale.ts';
import { chartModel, linePath, seriesSlot } from './series.ts';

const H = 180;
const TOP = 10;
const BOTTOM = 24;
const LEFT = 52;
const RIGHT = 12;

/**
 * 실험 시계열 한 지표: 그룹(노드)마다 선 하나. 색 칸은 모든 차트에서 같은 그룹이 같은 색이고, 범례가 이름을 글로 적는다
 * (색만으로 구분하지 않는다). x 축은 실행 첫 기록부터 지난 시간(초)이다.
 */
export function SeriesChart({
  lines,
  metric,
  groups,
}: {
  readonly lines: readonly SeriesLine[];
  readonly metric: string;
  readonly groups: readonly string[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(480);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) {
      return;
    }
    setWidth(el.clientWidth || 480);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 480));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const m = chartModel(lines, metric);
  const plot = { left: LEFT, top: TOP, width: Math.max(40, width - LEFT - RIGHT), height: H - TOP - BOTTOM };
  const ystep = (m.y.ticks[1] ?? m.y.hi) - (m.y.ticks[0] ?? m.y.lo) || 1;
  const xstep = (m.x.ticks[1] ?? m.x.hi) - (m.x.ticks[0] ?? m.x.lo) || 1;
  const yPos = (v: number) => plot.top + plot.height - ((v - m.y.lo) / (m.y.hi - m.y.lo || 1)) * plot.height;
  const xPos = (v: number) => plot.left + ((v - m.x.lo) / (m.x.hi - m.x.lo || 1)) * plot.width;

  return (
    <figure className="lab-chart">
      <figcaption className="lab-chart-h">
        <b>{metric}</b>
        {m.hidden > 0 ? <span className="muted"> 그 밖 {m.hidden}개 선은 생략</span> : null}
      </figcaption>
      <div ref={box} className="lab-chart-box">
        {m.lines.length === 0 ? (
          <div className="muted lab-chart-empty">아직 값이 없습니다.</div>
        ) : (
          <svg width={width} height={H} role="img" aria-label={`${metric} 시계열, 선 ${m.lines.length}개`}>
            {m.y.ticks.map((v) => (
              <g key={`y${v}`}>
                <line className="mc-grid" x1={plot.left} x2={plot.left + plot.width} y1={yPos(v)} y2={yPos(v)} />
                <text className="mc-tick" x={plot.left - 6} y={yPos(v) + 4} textAnchor="end">
                  {tickText(v, ystep)}
                </text>
              </g>
            ))}
            {m.x.ticks.map((v) => (
              <text key={`x${v}`} className="mc-tick" x={xPos(v)} y={H - 6} textAnchor="middle">
                {tickText(v, xstep)}s
              </text>
            ))}
            {m.lines.map((l) => (
              <path key={l.group} className={`lab-line s${seriesSlot(groups, l.group)}`} d={linePath(l.points, m.x, m.y, plot)} />
            ))}
          </svg>
        )}
      </div>
      {m.lines.length > 1 || (m.lines[0] !== undefined && m.lines[0].group !== '전체') ? (
        <ul className="lab-legend">
          {m.lines.map((l) => (
            <li key={l.group}>
              <span className={`lab-key s${seriesSlot(groups, l.group)}`} aria-hidden="true" />
              {l.group}
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
