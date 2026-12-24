import type { RunView, SeriesLine, TaskState } from '@api/harness.ts';

import { lineTicks, niceTicks, type Ticks } from '../../charts/scale.ts';

/** 한 차트에 그리는 선의 최대 수. 넘으면 나머지는 「그 밖 N개」로 알린다(색을 구분할 수 있는 만큼만). */
export const MAX_LINES = 6;

/** 계열 색 칸(`--lab-s1` ~ `--lab-s6`). 그룹 이름 순서대로 고정해 차트마다 같은 노드가 같은 색이다. */
export function seriesSlot(groups: readonly string[], group: string): number {
  const i = groups.indexOf(group);
  return i < 0 ? 0 : (i % MAX_LINES) + 1;
}

/** 시계열에 든 지표 이름(처음 나온 순서). */
export function metricsOf(lines: readonly SeriesLine[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    if (!out.includes(l.metric)) {
      out.push(l.metric);
    }
  }
  return out;
}

/** 모든 지표에 걸친 그룹 이름(정렬). 색 칸을 차트마다 같게 하려고 쓴다. */
export function groupsOf(lines: readonly SeriesLine[]): string[] {
  return [...new Set(lines.map((l) => l.group))].sort((a, b) => a.localeCompare(b));
}

export interface ChartModel {
  readonly lines: readonly SeriesLine[];
  /** 그리지 않은 선 수(MAX_LINES 넘음) */
  readonly hidden: number;
  readonly x: Ticks;
  readonly y: Ticks;
}

/** 지표 하나의 차트 모델: 점이 있는 선만, 점이 많은 선부터 MAX_LINES 개. 축은 그린 선의 값으로 잡는다. */
export function chartModel(all: readonly SeriesLine[], metric: string): ChartModel {
  const of = all.filter((l) => l.metric === metric && l.points.length > 0);
  const lines = [...of].sort((a, b) => b.points.length - a.points.length || a.group.localeCompare(b.group)).slice(0, MAX_LINES);
  const xs = lines.flatMap((l) => l.points.map((p) => p[0]));
  const ys = lines.flatMap((l) => l.points.map((p) => p[1]));
  const x = xs.length === 0 ? niceTicks(0, 1) : niceTicks(Math.min(...xs), Math.max(...xs), 5);
  return { lines, hidden: of.length - lines.length, x, y: lineTicks(ys) };
}

/** 모든 선의 점 가운데 `x` 에 가장 가까운 x. 점이 없으면 null. */
export function nearestX(lines: readonly SeriesLine[], x: number): number | null {
  let best: number | null = null;
  for (const [px] of lines.flatMap((l) => l.points)) {
    if (best === null || Math.abs(px - x) < Math.abs(best - x)) {
      best = px;
    }
  }
  return best;
}

/** 점들을 SVG 경로로(축 범위 → 화면 좌표). */
export function linePath(
  points: readonly (readonly [number, number])[],
  x: Ticks,
  y: Ticks,
  box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
): string {
  const sx = (v: number) => box.left + ((v - x.lo) / (x.hi - x.lo || 1)) * box.width;
  const sy = (v: number) => box.top + box.height - ((v - y.lo) / (y.hi - y.lo || 1)) * box.height;
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
}

/** 실행 진행 글: 「12 / 40 칸(30%)」, 전체를 모르면 「12 칸」. */
export function progressText(run: Pick<RunView, 'done' | 'total'>): string {
  if (run.total === null || run.total <= 0) {
    return `${run.done} 칸`;
  }
  const pct = Math.min(100, Math.round((run.done / run.total) * 100));
  return `${run.done} / ${run.total} 칸(${pct}%)`;
}

/** 진행 막대 비율(0~1). 전체를 모르면 null. */
export function progressRatio(run: Pick<RunView, 'done' | 'total'>): number | null {
  if (run.total === null || run.total <= 0) {
    return null;
  }
  return Math.min(1, run.done / run.total);
}

/** 작업 상태의 배지 색. 끝난 것, 사람 몫, 도는 것을 나눈다(글과 함께 쓴다). */
export function taskTone(state: TaskState): 'ok' | 'err' | 'wait' | 'run' | 'gray' | 'info' {
  switch (state) {
    case 'MERGED':
      return 'ok';
    case 'FAILED':
    case 'ESCALATED':
      return 'err';
    case 'AWAITING_APPROVAL':
      return 'wait';
    case 'CANCELLED':
    case 'NO_CHANGES':
      return 'gray';
    case 'PUBLISHING':
      return 'info';
    default:
      return 'run';
  }
}
