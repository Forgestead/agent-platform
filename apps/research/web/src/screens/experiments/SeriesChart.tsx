import type { SeriesLine } from '@api/harness.ts';
import { useLayoutEffect, useRef, useState } from 'react';

import { tickText } from '../../charts/scale.ts';
import { chartModel, linePath, nearestX, seriesSlot } from './series.ts';

const H = 180;
const TOP = 10;
const BOTTOM = 24;
const LEFT = 52;
const RIGHT = 12;

/**
 * 실험 시계열 한 지표: 그룹(노드)마다 선 하나. 색 칸은 모든 차트에서 같은 그룹이 같은 색이고, 범례가 이름을 글로 적는다
 * (색만으로 구분하지 않는다). x 축은 실행 첫 기록부터 지난 시간(초)이고, `xName` 을 주면 그 이름의 값이다. 가리키면 그 자리의
 * 값을 보인다.
 */
export function SeriesChart({
  lines,
  metric,
  groups,
  xName,
}: {
  readonly lines: readonly SeriesLine[];
  readonly metric: string;
  readonly groups: readonly string[];
  readonly xName?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(480);
  const [hover, setHover] = useState<number | null>(null);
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

  // 가리킨 x 에 가장 가까운 점의 x 와 선마다 그 근처 값
  const at = hover === null ? null : nearestX(m.lines, m.x.lo + ((hover - plot.left) / plot.width) * (m.x.hi - m.x.lo));
  const picked = at === null ? [] : m.lines.flatMap((l) => l.points.filter((p) => p[0] === at).map((p) => ({ group: l.group, y: p[1] })));
  const unit = xName === undefined ? 's' : '';

  return (
    <figure className="tm-chart">
      <figcaption className="tm-chart-h">
        <b>{metric}</b>
        {xName === undefined ? null : <span className="muted"> ({xName}별)</span>}
        {m.hidden > 0 ? <span className="muted"> 그 밖 {m.hidden}개 선은 생략</span> : null}
      </figcaption>
      <div
        ref={box}
        className="tm-chart-box"
        onPointerMove={(e) => setHover(e.clientX - e.currentTarget.getBoundingClientRect().left)}
        onPointerLeave={() => setHover(null)}
      >
        {m.lines.length === 0 ? (
          <div className="muted tm-chart-empty">아직 값이 없습니다.</div>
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
              <text key={`x${v}`} className="mc-tick" x={xPos(v)} y={H - 6} textAnchor={v === m.x.ticks.at(-1) ? 'end' : 'middle'}>
                {tickText(v, xstep)}
                {unit}
              </text>
            ))}
            {m.lines.map((l) => (
              <path key={l.group} className={`tm-line s${seriesSlot(groups, l.group)}`} d={linePath(l.points, m.x, m.y, plot)} />
            ))}
            {at === null ? null : <line className="mc-cross" x1={xPos(at)} x2={xPos(at)} y1={plot.top} y2={plot.top + plot.height} />}
            {at === null
              ? null
              : picked.map((p) => (
                  <circle key={p.group} className={`tm-dot s${seriesSlot(groups, p.group)}`} cx={xPos(at)} cy={yPos(p.y)} r={4} />
                ))}
          </svg>
        )}
        {at === null || picked.length === 0 ? null : (
          <div
            className="mc-tip tm-tip"
            role="presentation"
            style={{ left: Math.min(Math.max(xPos(at), 90), width - 90), top: plot.top - 2 }}
          >
            <div className="mt-s">
              {xName ?? '시간'} {at.toLocaleString('en-US')}
              {unit}
            </div>
            {picked.map((p) => (
              <div key={p.group} className="mt-n">
                {groups.length > 1 ? <span className={`tm-key s${seriesSlot(groups, p.group)}`} aria-hidden="true" /> : null}
                {groups.length > 1 ? `${p.group} ` : ''}
                <b>{p.y.toLocaleString('en-US', { maximumSignificantDigits: 5 })}</b>
              </div>
            ))}
          </div>
        )}
      </div>
      {m.lines.length > 1 || (m.lines[0] !== undefined && m.lines[0].group !== '전체') ? (
        <ul className="tm-legend">
          {m.lines.map((l) => (
            <li key={l.group}>
              <span className={`tm-key s${seriesSlot(groups, l.group)}`} aria-hidden="true" />
              {l.group}
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
