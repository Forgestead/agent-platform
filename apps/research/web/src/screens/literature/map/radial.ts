import { type Relation, RELATION_LABELS, RELATIONS } from '@api/research.ts';
import type { ComparisonView } from '@api/views.ts';

import { shortName } from './summary.ts';

/**
 * 관계도의 자리 계산(순수 함수). 가운데가 내 연구, 방향이 관계, 거리가 겹침이다: 많이 겹칠수록 가깝다.
 * 글자는 줄이지 않고 화면 폭에 맞춰 자리를 다시 잡는다. 겹치는 이름은 숨기고 툴팁과 옆 목록이 대신한다.
 */
export const NODE_R = 9;
const CHAR_PX = 11;
const LINE_PX = 14;
/** 겹침 5..1 의 고리 크기(바깥 고리 = 1). */
const RING: Readonly<Record<number, number>> = { 5: 0.4, 4: 0.55, 3: 0.7, 2: 0.85, 1: 1 };

export interface RadialNode {
  readonly item: ComparisonView;
  readonly x: number;
  readonly y: number;
  /** 이름을 적을 자리. 다른 것과 겹치면 null. */
  readonly label: { readonly text: string; readonly x: number; readonly y: number; readonly anchor: 'start' | 'middle' | 'end' } | null;
}

export interface Radial {
  readonly cx: number;
  readonly cy: number;
  readonly rings: readonly { readonly overlap: number; readonly rx: number; readonly ry: number }[];
  readonly sectors: readonly {
    readonly relation: Relation;
    readonly count: number;
    readonly x: number;
    readonly y: number;
    /** 이 갈래가 시작하는 금의 바깥 끝. 갈래가 하나면 null. */
    readonly edge: { readonly x: number; readonly y: number } | null;
  }[];
  readonly nodes: readonly RadialNode[];
}

interface Box {
  readonly l: number;
  readonly t: number;
  readonly r: number;
  readonly b: number;
}

/** 글의 폭 어림: 한글은 한 칸, 나머지는 0.58칸. */
export function textWidth(text: string, size = CHAR_PX): number {
  return [...text].reduce((w, c) => w + (/[\u1100-\uffff]/.test(c) ? 1 : 0.58), 0) * size;
}

const hit = (a: Box, b: Box) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

export function radialLayout(all: readonly ComparisonView[], width: number, height: number): Radial {
  const items = all.filter((c) => c.overlap !== null);
  const cx = width / 2;
  const cy = height / 2;
  const rx = Math.max(90, width / 2 - Math.min(64, width * 0.09));
  const ry = Math.max(90, height / 2 - 44);
  const at = (angle: number, k: number) => ({ x: cx + Math.cos(angle) * rx * k, y: cy + Math.sin(angle) * ry * k });

  const groups = RELATIONS.map((relation) => ({ relation, list: items.filter((c) => c.relation === relation) })).filter(
    (g) => g.list.length > 0,
  );
  const total = groups.reduce((n, g) => n + g.list.length + 1.5, 0);
  let from = -Math.PI / 2;
  const placed: { item: ComparisonView; x: number; y: number }[] = [];
  const sectors = groups.map(({ relation, list }) => {
    const span = (Math.PI * 2 * (list.length + 1.5)) / total;
    // 문헌마다 각도를 따로 주어 선이 다른 점을 지나지 않게 하고, 겹침이 같은 것끼리는 떨어뜨려 놓는다
    const sorted = [...list].sort((a, b) => b.overlap! - a.overlap!);
    const spread = [...sorted.filter((_, i) => i % 2 === 0), ...sorted.filter((_, i) => i % 2 === 1)];
    spread.forEach((item, i) => {
      placed.push({ item, ...at(from + (span * (i + 0.75)) / (list.length + 0.5), RING[item.overlap!]!) });
    });
    const label = at(from + span / 2, 1);
    const half = textWidth(`${RELATION_LABELS[relation]} ${list.length}`, 12) / 2 + 4;
    const angle = from + span / 2;
    const sector = {
      relation,
      count: list.length,
      x: clamp(label.x + Math.cos(angle) * 30, half, width - half),
      y: clamp(label.y + Math.sin(angle) * 28, 14, height - 8),
      edge: groups.length === 1 ? null : at(from, 1),
    };
    from += span;
    return sector;
  });

  const boxes: Box[] = [
    { l: cx - 38, t: cy - 16, r: cx + 38, b: cy + 16 },
    ...sectors.map((s) => ({ l: s.x - 40, t: s.y - 13, r: s.x + 40, b: s.y + 4 })),
    ...placed.map((p) => ({ l: p.x - NODE_R - 2, t: p.y - NODE_R - 2, r: p.x + NODE_R + 2, b: p.y + NODE_R + 2 })),
  ];
  const nodes = [...placed]
    .sort((a, b) => (b.item.overlap ?? 0) - (a.item.overlap ?? 0))
    .map((p): RadialNode => {
      const text = shortName(p.item);
      const w = textWidth(text);
      const gap = NODE_R + 5;
      const spots = [
        { x: p.x, y: p.y + gap + 9, anchor: 'middle' as const, l: p.x - w / 2, t: p.y + gap - 2 },
        { x: p.x + gap, y: p.y + 4, anchor: 'start' as const, l: p.x + gap, t: p.y - LINE_PX / 2 },
        { x: p.x - gap, y: p.y + 4, anchor: 'end' as const, l: p.x - gap - w, t: p.y - LINE_PX / 2 },
        { x: p.x, y: p.y - gap - 1, anchor: 'middle' as const, l: p.x - w / 2, t: p.y - gap - LINE_PX + 2 },
      ];
      for (const s of spots) {
        const box = { l: s.l, t: s.t, r: s.l + w, b: s.t + LINE_PX };
        const inside = box.l >= 2 && box.r <= width - 2 && box.t >= 0 && box.b <= height;
        if (inside && !boxes.some((b) => hit(b, box))) {
          boxes.push(box);
          return { item: p.item, x: p.x, y: p.y, label: { text, x: s.x, y: s.y, anchor: s.anchor } };
        }
      }
      return { item: p.item, x: p.x, y: p.y, label: null };
    });
  return {
    cx,
    cy,
    rings: [1, 2, 3, 4, 5].map((overlap) => ({ overlap, rx: rx * RING[overlap]!, ry: ry * RING[overlap]! })),
    sectors,
    nodes,
  };
}
