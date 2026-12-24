import { RELATION_LABELS } from '@api/research.ts';
import type { ComparisonView } from '@api/views.ts';
import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { NODE_R, radialLayout, type RadialNode } from './radial.ts';
import { isAlert } from './summary.ts';

/** 관계도: 가운데가 내 연구. 방향은 관계, 가까울수록 많이 겹치고, 실선이면 내 연구를 뒷받침한다. */
export function RadialView({
  items,
  selected,
  onSelect,
}: {
  readonly items: readonly ComparisonView[];
  readonly selected: number | null;
  readonly onSelect: (referenceId: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [tip, setTip] = useState<RadialNode | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) {
      return;
    }
    const measure = () => setWidth(Math.round(el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = width < 520 ? 420 : 520;
  const g = useMemo(() => (width === 0 ? null : radialLayout(items, width, height)), [items, width, height]);

  const onKey = (e: KeyboardEvent, id: number) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(id);
    }
  };

  return (
    <div className="lm-radial" ref={box} style={{ height }}>
      {g === null ? null : (
        <svg width={width} height={height} role="group" aria-label="내 연구와 선행연구의 관계도">
          {g.rings.map((r) => (
            <ellipse key={r.overlap} className={`lm-ring${r.overlap >= 4 ? ' near' : ''}`} cx={g.cx} cy={g.cy} rx={r.rx} ry={r.ry} />
          ))}
          {g.sectors.map((s) =>
            s.edge === null ? null : <line key={s.relation} className="lm-sector" x1={g.cx} y1={g.cy} x2={s.edge.x} y2={s.edge.y} />,
          )}
          {g.nodes.map(({ item, x, y }) => (
            <line
              key={item.id}
              className={`lm-link${item.supports.length > 0 ? ' backs' : ''}${selected === item.referenceId ? ' on' : ''}`}
              x1={g.cx}
              y1={g.cy}
              x2={x}
              y2={y}
            />
          ))}
          {g.sectors.map((s) => (
            <text key={s.relation} className="lm-sector-l" x={s.x} y={s.y} textAnchor="middle">
              {RELATION_LABELS[s.relation]} {s.count}
            </text>
          ))}
          <g aria-hidden="true">
            <rect className="lm-me" x={g.cx - 34} y={g.cy - 14} width={68} height={28} rx={14} />
            <text className="lm-me-t" x={g.cx} y={g.cy + 4} textAnchor="middle">
              내 연구
            </text>
          </g>
          {g.nodes.map((n) => {
            const { item, x, y, label } = n;
            const on = selected === item.referenceId;
            return (
              <g
                key={item.id}
                className={`lm-node${isAlert(item) ? ' alert' : ''}${item.basis === 'ABSTRACT' ? ' abstract' : ''}${on ? ' on' : ''}`}
                role="button"
                tabIndex={0}
                aria-pressed={on}
                aria-label={`${item.referenceTitle}, ${RELATION_LABELS[item.relation]}, 겹침 ${item.overlap}/5${item.supports.length > 0 ? ', 내 연구를 뒷받침함' : ''}`}
                onClick={() => onSelect(item.referenceId)}
                onKeyDown={(e) => onKey(e, item.referenceId)}
                onPointerEnter={() => setTip(n)}
                onPointerLeave={() => setTip(null)}
                onFocus={() => setTip(n)}
                onBlur={() => setTip(null)}
              >
                <circle className="lm-hit" cx={x} cy={y} r={15} />
                {on ? <circle className="lm-sel" cx={x} cy={y} r={NODE_R + 5} /> : null}
                <circle className="lm-dot" cx={x} cy={y} r={NODE_R} />
                {isAlert(item) ? (
                  <text className="lm-bang" x={x} y={y + 4} textAnchor="middle">
                    !
                  </text>
                ) : null}
                {label === null ? null : (
                  <text className="lm-name" x={label.x} y={label.y} textAnchor={label.anchor}>
                    {label.text}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {tip === null ? null : <Tip n={tip} width={width} />}
    </div>
  );
}

const TIP_W = 260;

function Tip({ n, width }: { readonly n: RadialNode; readonly width: number }) {
  const left = Math.min(Math.max(n.x - TIP_W / 2, 4), Math.max(4, width - TIP_W - 4));
  const below = n.y < 180;
  return (
    <div
      className="lm-tip"
      aria-hidden="true"
      style={{ left, width: TIP_W, ...(below ? { top: n.y + 18 } : { top: n.y - 18, translate: '0 -100%' }) }}
    >
      <b>{n.item.referenceTitle}</b>
      <span className="muted">
        {n.item.referenceYear ?? '연도 미상'}, {RELATION_LABELS[n.item.relation]}, 겹침 {n.item.overlap}/5
      </span>
      {n.item.gist === null ? null : <span>{n.item.gist}</span>}
    </div>
  );
}

export function RadialLegend({ hasAbstract }: { readonly hasAbstract: boolean }) {
  return (
    <ul className="lm-legend" aria-label="관계도 읽는 법">
      <li>가운데에 가까울수록 많이 겹칩니다</li>
      <li>
        <svg width="16" height="16" aria-hidden="true" className="lm-node alert">
          <circle className="lm-dot" cx="8" cy="8" r="7" />
          <text className="lm-bang" x="8" y="12" textAnchor="middle">
            !
          </text>
        </svg>
        핵심 주장이 겹침
      </li>
      <li>
        <svg width="24" height="10" aria-hidden="true">
          <line className="lm-link backs" x1="0" y1="5" x2="24" y2="5" />
        </svg>
        내 연구를 뒷받침함
      </li>
      {hasAbstract ? (
        <li>
          <svg width="16" height="16" aria-hidden="true" className="lm-node abstract">
            <circle className="lm-dot" cx="8" cy="8" r="6" />
          </svg>
          초록만 보고 비교함
        </li>
      ) : null}
    </ul>
  );
}
