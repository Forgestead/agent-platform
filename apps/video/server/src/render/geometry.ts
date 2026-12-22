import type { VisualElement, VisualScene } from '../api/visual.ts';

/**
 * 화면 설계의 자리 계산(칸 단위). 검사(`visual-check.ts`)와 장면 쪽(`page.ts`)이 같은 계산을 쓴다.
 * 요소의 부분(목록 항목, 격자 줄과 칸, 표 줄, 그래프 계열)도 자리를 가진다. 화살표는 자리가 없다.
 */

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 부분 참조를 푼 것. `part` 가 null 이면 요소 전체. */
export interface ParsedRef {
  readonly id: string;
  readonly part: string | null;
}

export function parseRef(ref: string): ParsedRef {
  const dot = ref.indexOf('.');
  return dot < 0 ? { id: ref, part: null } : { id: ref.slice(0, dot), part: ref.slice(dot + 1) };
}

/** 격자에서 이름 자리(왼쪽 줄 이름 열, 위 칸 이름 줄)를 뺀 칸 영역. */
export function gridBody(el: Extract<VisualElement, { kind: 'grid' }>): Rect {
  const [x, y] = el.at;
  const [w, h] = el.size;
  const left = el.rowLabels === null ? 0 : Math.min(2, w * 0.25);
  const top = el.colLabels === null ? 0 : Math.min(0.6, h * 0.2);
  return { x: x + left, y: y + top, w: w - left, h: h - top };
}

/** 부분 이름이 그 요소에 맞으면 [줄, 칸](0부터, 없는 축은 null), 아니면 null. */
export function partIndex(el: VisualElement, part: string): { row: number | null; col: number | null } | null {
  const num = (s: string | undefined) => (s === undefined ? null : Number(s) - 1);
  switch (el.kind) {
    case 'bullets': {
      const m = /^(\d+)$/.exec(part);
      const i = num(m?.[1]);
      return i !== null && i >= 0 && i < el.items.length ? { row: i, col: null } : null;
    }
    case 'grid': {
      const m = /^(?:r(\d+))?(?:c(\d+))?$/.exec(part);
      if (m === null || (m[1] === undefined && m[2] === undefined)) {
        return null;
      }
      const row = num(m[1]);
      const col = num(m[2]);
      const cols = el.rows[0]?.length ?? 0;
      if ((row !== null && (row < 0 || row >= el.rows.length)) || (col !== null && (col < 0 || col >= cols))) {
        return null;
      }
      return { row, col };
    }
    case 'table': {
      const m = /^r(\d+)$/.exec(part);
      const i = num(m?.[1]);
      return i !== null && i >= 0 && i < el.rows.length ? { row: i, col: null } : null;
    }
    case 'chart': {
      const m = /^s(\d+)$/.exec(part);
      const i = num(m?.[1]);
      return i !== null && i >= 0 && i < el.series.length ? { row: i, col: null } : null;
    }
    default:
      return null;
  }
}

/** 요소 전체의 자리. 화살표는 null. */
export function rectOf(el: VisualElement): Rect | null {
  if (el.kind === 'arrow') {
    return null;
  }
  return { x: el.at[0], y: el.at[1], w: el.size[0], h: el.size[1] };
}

/** 부분의 자리. 그래프 계열은 그래프 전체다. */
export function partRect(el: VisualElement, part: string): Rect | null {
  const whole = rectOf(el);
  const idx = partIndex(el, part);
  if (whole === null || idx === null) {
    return null;
  }
  switch (el.kind) {
    case 'bullets': {
      const h = whole.h / el.items.length;
      return { x: whole.x, y: whole.y + h * (idx.row ?? 0), w: whole.w, h };
    }
    case 'grid': {
      const body = gridBody(el);
      const cols = el.rows[0]?.length ?? 1;
      const cw = body.w / cols;
      const ch = body.h / el.rows.length;
      return {
        x: idx.col === null ? body.x : body.x + cw * idx.col,
        y: idx.row === null ? body.y : body.y + ch * idx.row,
        w: idx.col === null ? body.w : cw,
        h: idx.row === null ? body.h : ch,
      };
    }
    case 'table': {
      const h = whole.h / (el.rows.length + 1);
      return { x: whole.x, y: whole.y + h * ((idx.row ?? 0) + 1), w: whole.w, h };
    }
    default:
      return whole;
  }
}

/** 참조(요소나 부분)의 자리. 없거나 자리가 없는 요소면 null. */
export function refRect(scene: VisualScene, ref: string): Rect | null {
  const { id, part } = parseRef(ref);
  const el = scene.elements.find((e) => e.id === id);
  if (el === undefined) {
    return null;
  }
  return part === null ? rectOf(el) : partRect(el, part);
}

/** 두 자리가 겹치는 넓이(칸²). */
export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * 두 자리의 중심을 잇는 선이 자리의 테두리와 만나는 점(화살표의 시작과 끝). 테두리에서 `gap` 칸 띄운다.
 */
export function edgePoint(from: Rect, to: Rect, gap = 0.08): { x: number; y: number } {
  const cx = from.x + from.w / 2;
  const cy = from.y + from.h / 2;
  const dx = to.x + to.w / 2 - cx;
  const dy = to.y + to.h / 2 - cy;
  if (dx === 0 && dy === 0) {
    return { x: cx, y: cy };
  }
  const sx = dx === 0 ? Infinity : from.w / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : from.h / 2 / Math.abs(dy);
  const s = Math.min(sx, sy);
  const len = Math.hypot(dx, dy);
  const k = s + gap / len;
  return { x: cx + dx * k, y: cy + dy * k };
}
