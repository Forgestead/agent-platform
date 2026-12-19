import { EXPERIMENT_STATUS_LABELS, type ExperimentStatus } from '@api/research.ts';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { metricValue, pad3 } from '../lib/format.ts';
import { barPath, barTicks, lineTicks, pointTone, tickText } from './scale.ts';

/**
 * 실험별 지표 하나(막대 또는 선). 계열이 하나라 범례 없이 제목이 무엇을 그렸는지 말한다(dataviz: 한 계열 = 1번 색).
 * 막대는 24px 이하, 값 쪽 끝만 4px 둥글게. 선은 2px, 점은 반지름 4 에 면 색 테두리 2px. 격자는 가는 실선.
 * 값 글은 최댓값과 마지막 실험만 붙이고(모든 점에 숫자를 달지 않는다), 나머지는 마우스·키보드 초점의 풍선과 표 보기로 읽는다.
 */
export interface MetricPoint {
  readonly id: number;
  readonly no: number;
  readonly title: string;
  readonly status: ExperimentStatus;
  readonly value: number;
  readonly unit: string | null;
}

export type ChartMode = 'bar' | 'line';

const PLOT_H = 200;
const TOP = 22;
const BOTTOM = 30;
const RIGHT = 14;
const BAR_MAX = 24;

export function MetricChart({
  points,
  metric,
  mode,
  onPick,
}: {
  readonly points: readonly MetricPoint[];
  readonly metric: string;
  readonly mode: ChartMode;
  readonly onPick?: (id: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) {
      return;
    }
    setWidth(el.clientWidth || 560);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 560));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => setHover(null), [metric, mode, points.length]);

  const values = points.map((p) => p.value);
  const t = mode === 'bar' ? barTicks(values) : lineTicks(values);
  const step = (t.ticks[1] ?? t.hi) - (t.ticks[0] ?? t.lo) || 1;
  const labels = t.ticks.map((v) => tickText(v, step));
  const left = Math.max(28, Math.max(...labels.map((l) => l.length)) * 6.6 + 12);
  const plotW = Math.max(60, width - left - RIGHT);
  const n = points.length;
  const band = plotW / Math.max(1, n);
  const y = (v: number) => TOP + PLOT_H - ((v - t.lo) / (t.hi - t.lo || 1)) * PLOT_H;
  const cx = (i: number) => left + band * i + band / 2;
  const base = y(Math.max(t.lo, Math.min(t.hi, 0)));
  const barW = Math.max(4, Math.min(BAR_MAX, band * 0.6));
  const labelEvery = Math.max(1, Math.ceil(38 / band));
  const H = TOP + PLOT_H + BOTTOM;

  // 값 글: 최댓값과 마지막 실험(같으면 하나)
  let maxI = 0;
  values.forEach((v, i) => {
    if (v > (values[maxI] ?? -Infinity)) {
      maxI = i;
    }
  });
  const labelled = new Set(n === 0 ? [] : [maxI, n - 1]);

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${cx(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const hp = hover === null ? null : points[hover];

  const onKey = (e: KeyboardEvent<SVGGElement>, i: number) => {
    const p = points[i];
    if ((e.key === 'Enter' || e.key === ' ') && p !== undefined && onPick !== undefined) {
      e.preventDefault();
      onPick(p.id);
    }
  };

  return (
    <div className="mchart" ref={box} onMouseLeave={() => setHover(null)}>
      <svg
        width={width}
        height={H}
        role="img"
        aria-label={`실험별 ${metric} ${mode === 'bar' ? '막대' : '선'} 차트, 실험 ${n}개. 표 보기로 값을 모두 읽을 수 있습니다.`}
      >
        {/* 격자와 눈금 */}
        {t.ticks.map((v, i) => (
          <g key={v}>
            <line x1={left} x2={left + plotW} y1={y(v)} y2={y(v)} className="mc-grid" />
            <text x={left - 8} y={y(v)} dy="0.32em" textAnchor="end" className="mc-tick">
              {labels[i]}
            </text>
          </g>
        ))}
        {mode === 'bar' ? <line x1={left} x2={left + plotW} y1={base} y2={base} className="mc-axis" /> : null}

        {/* 십자선(선 차트) */}
        {mode === 'line' && hover !== null ? <line x1={cx(hover)} x2={cx(hover)} y1={TOP} y2={TOP + PLOT_H} className="mc-cross" /> : null}

        {/* 자료 */}
        {mode === 'bar'
          ? points.map((p, i) => (
              <path
                key={p.id}
                d={barPath(cx(i) - barW / 2, barW, base, y(p.value))}
                className={`mc-bar ${pointTone(p.status)}${hover !== null && hover !== i ? ' dim' : ''}`}
              />
            ))
          : null}
        {mode === 'line' && n > 0 ? (
          <>
            <path d={linePath} className="mc-line" />
            {points.map((p, i) => (
              <circle key={p.id} cx={cx(i)} cy={y(p.value)} r={hover === i ? 5.5 : 4} className={`mc-dot ${pointTone(p.status)}`} />
            ))}
          </>
        ) : null}

        {/* 값 글(일부만) */}
        {points.map((p, i) =>
          labelled.has(i) ? (
            <text
              key={`v${p.id}`}
              x={cx(i)}
              y={p.value >= 0 || mode === 'line' ? y(p.value) - (mode === 'line' ? 10 : 6) : y(p.value) + 14}
              textAnchor="middle"
              className="mc-val"
            >
              {metricValue(p.value)}
            </text>
          ) : null,
        )}

        {/* x 축 글 */}
        {points.map((p, i) =>
          i % labelEvery === 0 || i === n - 1 ? (
            <text key={`x${p.id}`} x={cx(i)} y={TOP + PLOT_H + 18} textAnchor="middle" className="mc-x">
              #{pad3(p.no)}
            </text>
          ) : null,
        )}

        {/* 마우스·키보드 대상: 띠 전체(표시보다 넓게) */}
        {points.map((p, i) => (
          <g
            key={`h${p.id}`}
            tabIndex={0}
            role={onPick === undefined ? 'img' : 'button'}
            aria-label={`실험 ${pad3(p.no)} ${p.title}: ${metricValue(p.value)}${p.unit ?? ''}, ${EXPERIMENT_STATUS_LABELS[p.status]}`}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onClick={() => onPick?.(p.id)}
            onKeyDown={(e) => onKey(e, i)}
            className="mc-hit"
          >
            <rect x={left + band * i} y={TOP - 8} width={band} height={PLOT_H + 8 + BOTTOM - 4} fill="transparent" />
          </g>
        ))}
      </svg>
      {hp === null || hp === undefined || hover === null ? null : (
        <div
          className="mc-tip"
          role="presentation"
          style={{
            left: Math.min(Math.max(cx(hover), 90), width - 90),
            // 값 글(막대 위 6px, 선 위 10px) 위로 띄운다
            top: Math.max(4, y(hp.value) - 24),
          }}
        >
          <div className="mt-v">
            {metricValue(hp.value)}
            {hp.unit === null ? null : <span className="mt-u">{hp.unit}</span>}
          </div>
          <div className="mt-n">
            <span className={`mt-key ${pointTone(hp.status)}`} aria-hidden="true" />#{pad3(hp.no)} {hp.title}
          </div>
          <div className="mt-s">{EXPERIMENT_STATUS_LABELS[hp.status]}</div>
        </div>
      )}
    </div>
  );
}
