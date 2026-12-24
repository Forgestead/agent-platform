import type { SeriesLine } from '@api/harness.ts';
import { expect, test } from 'bun:test';

import {
  chartModel,
  groupsOf,
  linePath,
  MAX_LINES,
  metricsOf,
  progressRatio,
  progressText,
  seriesSlot,
} from '../src/screens/experiments/series.ts';

const line = (group: string, metric: string, points: [number, number][]): SeriesLine => ({ group, metric, points });

test('지표 이름은 처음 나온 순서, 그룹은 정렬해 차트마다 같은 색 칸을 쓴다', () => {
  const lines = [line('b', 'p95', [[0, 1]]), line('a', 'p95', [[0, 2]]), line('a', 'rps', [[0, 3]])];
  expect(metricsOf(lines)).toEqual(['p95', 'rps']);
  const groups = groupsOf(lines);
  expect(groups).toEqual(['a', 'b']);
  expect(seriesSlot(groups, 'a')).toBe(1);
  expect(seriesSlot(groups, 'b')).toBe(2);
  // 모르는 그룹은 기본 칸
  expect(seriesSlot(groups, 'z')).toBe(0);
});

test('차트 모델: 점이 많은 선부터 최대 개수만 그리고 나머지 수를 알린다', () => {
  const lines = Array.from({ length: MAX_LINES + 2 }, (_, i) =>
    line(
      `n${i}`,
      'p95',
      Array.from({ length: i + 1 }, (_, k) => [k, k * 2] as [number, number]),
    ),
  );
  lines.push(line('empty', 'p95', []));
  const m = chartModel(lines, 'p95');
  expect(m.lines).toHaveLength(MAX_LINES);
  expect(m.lines[0]?.group).toBe(`n${MAX_LINES + 1}`);
  expect(m.hidden).toBe(2);
  expect(m.x.lo).toBeLessThanOrEqual(0);
  expect(m.y.hi).toBeGreaterThanOrEqual(2 * MAX_LINES + 2);
});

test('선 경로: 축 범위의 끝은 상자의 끝에 놓인다', () => {
  const x = { lo: 0, hi: 10, ticks: [0, 10] };
  const y = { lo: 0, hi: 100, ticks: [0, 100] };
  const d = linePath(
    [
      [0, 0],
      [10, 100],
    ],
    x,
    y,
    { left: 10, top: 5, width: 200, height: 100 },
  );
  expect(d).toBe('M10.0,105.0L210.0,5.0');
});

test('진행 글과 막대: 전체를 모르면 끝난 수만', () => {
  expect(progressText({ done: 12, total: 40 })).toBe('40회 중 12회 완료');
  expect(progressText({ done: 3, total: null })).toBe('3회 완료');
  expect(progressRatio({ done: 50, total: 40 })).toBe(1);
  expect(progressRatio({ done: 1, total: 0 })).toBeNull();
});
