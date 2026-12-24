import type { SeriesLine } from '../api/harness.ts';
import type { CsvChartView } from '../api/views.ts';
import { readCsv } from './files.ts';

const READ_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 100_000;
/** 선 하나에 싣는 점의 최대 수. 넘으면 고르게 솎는다. */
export const CHART_POINTS = 400;
/** 묶음(모델, 시드 이름)으로 볼 열의 최대 값 수. 넘으면 이름이 아니라 자료로 본다. */
const MAX_GROUPS = 12;
const MIN_ROWS = 3;
const X_NAME = /^(global_?)?(step|steps|epoch|iter|iters|iteration|round|time|timestamp|t|sec|secs|seconds|elapsed(_?s)?|index|idx|x)$/i;
const ONE_GROUP = '전체';

/** csv 의 숫자 열을 꺾은선으로. 이어지는 값(학습 곡선, 시계열)일 때만 그린다. 모델 비교 같은 표는 선으로 잇지 않는다. */
export function csvChart(file: string): CsvChartView {
  const { rows, partial } = readCsv(file, READ_BYTES, MAX_ROWS);
  return { ...chartOf(rows), truncated: partial || rows.length >= MAX_ROWS };
}

const cellNumber = (cell: string | undefined): number | null => {
  const text = (cell ?? '').trim();
  const n = text === '' ? NaN : Number(text);
  return Number.isFinite(n) ? n : null;
};
const EMPTY = /^(|nan|null|none|na|n\/a|-?inf(inity)?)$/i;

export function chartOf(rows: readonly (readonly string[])[]): Omit<CsvChartView, 'truncated'> {
  const [head = [], ...rest] = rows;
  const body = rest.filter((r) => r.some((c) => c.trim() !== ''));
  const none = { x: null, lines: [] };
  if (body.length < MIN_ROWS) {
    return none;
  }
  const columns = head.map((name, i) => {
    const cells = body.map((r) => (r[i] ?? '').trim());
    const filled = cells.filter((c) => !EMPTY.test(c));
    const numeric = filled.length > 0 && filled.every((c) => cellNumber(c) !== null);
    return { name: name.trim() === '' ? `열 ${i + 1}` : name.trim(), i, numeric, distinct: numeric ? 0 : new Set(cells).size };
  });
  const texts = columns.filter((c) => !c.numeric && c.distinct > 1);
  const numbers = columns.filter((c) => c.numeric);
  // 글 열이 둘 이상이거나 값이 너무 다양하면 무엇으로 묶을지 알 수 없다
  const group = texts[0];
  if (texts.length > 1 || (group !== undefined && group.distinct > MAX_GROUPS)) {
    return none;
  }
  const groups = new Map<string, (readonly string[])[]>();
  for (const row of body) {
    const key = group === undefined ? ONE_GROUP : (row[group.i] ?? '').trim() || '(빈 값)';
    const of = groups.get(key);
    if (of === undefined) {
      groups.set(key, [row]);
    } else {
      of.push(row);
    }
  }
  const rising = (i: number): boolean =>
    [...groups.values()].every((of) =>
      of.every((r, k) => cellNumber(r[i]) !== null && (k === 0 || cellNumber(r[i])! > cellNumber(of[k - 1]![i])!)),
    );
  const named = numbers.find((c) => X_NAME.test(c.name) && rising(c.i));
  const x = named ?? (numbers[0] !== undefined && numbers.length > 1 && rising(numbers[0].i) ? numbers[0] : undefined);
  // 가로축 열이 없으면 행 순서로 잇는다. 묶음까지 있으면 이어지는 값인지 알 수 없어 그리지 않는다
  if (x === undefined && group !== undefined) {
    return none;
  }
  const lines: SeriesLine[] = [];
  for (const metric of numbers.filter((c) => c !== x)) {
    for (const [key, of] of groups) {
      const points = of.flatMap((r, k) => {
        const y = cellNumber(r[metric.i]);
        return y === null ? [] : [[x === undefined ? k + 1 : cellNumber(r[x.i])!, y] as const];
      });
      if (points.length >= 2) {
        lines.push({ group: key, metric: metric.name, points: thin(points) });
      }
    }
  }
  return { x: x?.name ?? null, lines };
}

/** 고르게 솎되 첫 점과 끝 점은 남긴다. 구간마다 가장 낮은 값과 높은 값을 남겨 튀는 곳이 사라지지 않게 한다. */
function thin(points: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  if (points.length <= CHART_POINTS) {
    return [...points];
  }
  const inner = points.slice(1, -1);
  const buckets = (CHART_POINTS - 2) / 2;
  const out: (readonly [number, number])[] = [points[0]!];
  for (let b = 0; b < buckets; b++) {
    const of = inner.slice(Math.floor((b * inner.length) / buckets), Math.floor(((b + 1) * inner.length) / buckets));
    const low = of.reduce((a, p) => (p[1] < a[1] ? p : a));
    const high = of.reduce((a, p) => (p[1] > a[1] ? p : a));
    out.push(...(low === high ? [low] : low[0] < high[0] ? [low, high] : [high, low]));
  }
  return [...out, points.at(-1)!];
}
