/** 차트 눈금과 막대 모양 계산(순수 함수, 시험: test/scale.test.ts). */

import type { ExperimentStatus } from '@api/research.ts';

/**
 * 점 하나의 결: 실패하거나 중단된 실험의 값은 성공한 실험과 같은 색으로 그리지 않는다(참고값이라 점선 테두리, 빈 점).
 * 색만으로 가르지 않도록 모양도 다르게 그린다.
 */
export function pointTone(status: ExperimentStatus): 'ok' | 'failed' {
  return status === 'FAILED' || status === 'ABORTED' ? 'failed' : 'ok';
}

export interface Ticks {
  readonly lo: number;
  readonly hi: number;
  readonly ticks: readonly number[];
}

/** 1·2·2.5·5·10 배수 중 범위를 `count` 칸 안팎으로 나누는 간격. */
export function niceStep(range: number, count: number): number {
  if (!(range > 0) || !(count > 0)) {
    return 1;
  }
  const raw = range / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * pow;
}

/** 값 범위를 덮는 깔끔한 눈금. 같은 값만 있으면 위아래로 넓힌다. */
export function niceTicks(min: number, max: number, count = 4): Ticks {
  let a = Math.min(min, max);
  let b = Math.max(min, max);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return { lo: 0, hi: 1, ticks: [0, 1] };
  }
  if (a === b) {
    const pad = a === 0 ? 1 : Math.abs(a) * 0.1;
    a -= pad;
    b += pad;
  }
  const step = niceStep(b - a, count);
  const lo = Math.floor(a / step + 1e-9) * step;
  const hi = Math.ceil(b / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) {
    ticks.push(Number(v.toPrecision(12)));
  }
  return { lo: ticks[0] ?? lo, hi: ticks[ticks.length - 1] ?? hi, ticks };
}

/** 막대: 0 을 꼭 넣는다(막대는 기준선에서 자란다). */
export function barTicks(values: readonly number[], count = 4): Ticks {
  if (values.length === 0) {
    return niceTicks(0, 1, count);
  }
  return niceTicks(Math.min(0, ...values), Math.max(0, ...values), count);
}

/** 선: 값 범위만(위아래로 조금 여유). 음수가 없으면 축도 0 아래로 내리지 않는다. */
export function lineTicks(values: readonly number[], count = 4): Ticks {
  if (values.length === 0) {
    return niceTicks(0, 1, count);
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = (max - min) * 0.08;
  return niceTicks(min >= 0 ? Math.max(0, min - pad) : min - pad, max + pad, count);
}

/** 눈금 글: 1만 이상은 1.2만 꼴이 아니라 국제 표기 10K·1.2M(축 한 개 안에서 같은 꼴). 작은 수는 필요한 만큼만 소수. */
export function tickText(v: number, step: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e6) {
    return `${trim(v / 1e6, 1)}M`;
  }
  if (abs >= 1e4) {
    return `${trim(v / 1e3, 1)}K`;
  }
  // 간격의 소수 자리만큼(0.25 -> 2, 2.5 -> 1, 25 -> 0)
  const decimals = (step.toFixed(6).replace(/0+$/, '').split('.')[1] ?? '').length;
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function trim(v: number, d: number): string {
  return String(Number(v.toFixed(d)));
}

/**
 * 막대 모양(SVG path): 기준선(`base`) 쪽은 네모, 값 쪽 끝만 둥글게(반지름 `r`). 음수 막대는 아래로 자라고 아래 끝이 둥글다.
 * `x` 는 왼쪽, `w` 는 너비, `y` 는 값 끝의 y 좌표.
 */
export function barPath(x: number, w: number, base: number, y: number, r = 4): string {
  const h = Math.abs(base - y);
  if (h < 0.5) {
    return `M${x},${base}h${w}`;
  }
  const rr = Math.max(0, Math.min(r, w / 2, h));
  const up = y < base;
  const f = (n: number) => Number(n.toFixed(2));
  if (up) {
    return `M${f(x)},${f(base)}V${f(y + rr)}Q${f(x)},${f(y)} ${f(x + rr)},${f(y)}H${f(x + w - rr)}Q${f(x + w)},${f(y)} ${f(x + w)},${f(y + rr)}V${f(base)}Z`;
  }
  return `M${f(x)},${f(base)}V${f(y - rr)}Q${f(x)},${f(y)} ${f(x + rr)},${f(y)}H${f(x + w - rr)}Q${f(x + w)},${f(y)} ${f(x + w)},${f(y - rr)}V${f(base)}Z`;
}

/** 가장 많이 나온 단위(없으면 null). */
export function commonUnit(units: readonly (string | null)[]): string | null {
  const n = new Map<string, number>();
  for (const u of units) {
    if (u !== null && u.trim() !== '') {
      n.set(u, (n.get(u) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  let max = 0;
  for (const [u, c] of n) {
    if (c > max) {
      best = u;
      max = c;
    }
  }
  return best;
}

/** 지표 이름을 실험에 나온 횟수 많은 순으로(같으면 이름순). */
export function metricNames(experiments: readonly { readonly metrics: readonly { readonly name: string }[] }[]): string[] {
  const n = new Map<string, number>();
  for (const e of experiments) {
    for (const m of e.metrics) {
      n.set(m.name, (n.get(m.name) ?? 0) + 1);
    }
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
}
