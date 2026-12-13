import { describe, expect, test } from 'bun:test';

import { barPath, barTicks, commonUnit, lineTicks, metricNames, niceStep, niceTicks, pointTone, tickText } from '../src/charts/scale.ts';

test('실패, 중단된 실험의 값은 성공한 실험과 다른 결로 그린다', () => {
  expect(pointTone('DONE')).toBe('ok');
  expect(pointTone('RUNNING')).toBe('ok');
  expect(pointTone('FAILED')).toBe('failed');
  expect(pointTone('ABORTED')).toBe('failed');
});

describe('scale', () => {
  test('깔끔한 간격', () => {
    expect(niceStep(1, 4)).toBe(0.25);
    expect(niceStep(100, 4)).toBe(25);
    expect(niceStep(7, 4)).toBe(2);
    expect(niceStep(0, 4)).toBe(1);
  });

  test('눈금은 범위를 덮는다', () => {
    const t = niceTicks(0.12, 0.93, 4);
    expect(t.lo).toBeLessThanOrEqual(0.12);
    expect(t.hi).toBeGreaterThanOrEqual(0.93);
    expect(t.ticks[0]).toBe(t.lo);
    expect(t.ticks[t.ticks.length - 1]).toBe(t.hi);
  });

  test('같은 값만 있으면 넓힌다', () => {
    const t = niceTicks(5, 5);
    expect(t.lo).toBeLessThan(5);
    expect(t.hi).toBeGreaterThan(5);
  });

  test('막대 눈금은 0 을 넣는다', () => {
    expect(barTicks([0.8, 0.9]).lo).toBe(0);
    expect(barTicks([-3, 4]).lo).toBeLessThanOrEqual(-3);
    expect(barTicks([]).ticks.length).toBeGreaterThan(1);
  });

  test('선 눈금은 값 범위만', () => {
    const t = lineTicks([0.81, 0.86, 0.9]);
    expect(t.lo).toBeGreaterThan(0.5);
    expect(t.hi).toBeGreaterThanOrEqual(0.9);
  });

  test('눈금 글', () => {
    expect(tickText(0.25, 0.25)).toBe('0.25');
    expect(tickText(0.5, 0.25)).toBe('0.50');
    expect(tickText(20, 5)).toBe('20');
    expect(tickText(7.5, 2.5)).toBe('7.5');
    expect(tickText(0.05, 0.05)).toBe('0.05');
    expect(tickText(12_000, 2000)).toBe('12K');
    expect(tickText(2_500_000, 500_000)).toBe('2.5M');
  });

  test('막대는 값 쪽 끝만 둥글다', () => {
    const up = barPath(10, 20, 100, 40, 4);
    expect(up.startsWith('M10,100V44')).toBe(true);
    expect(up.endsWith('V100Z')).toBe(true);
    const down = barPath(10, 20, 100, 160, 4);
    expect(down.startsWith('M10,100V156')).toBe(true);
    expect(barPath(10, 20, 100, 100)).toBe('M10,100h20');
  });

  test('흔한 단위와 지표 이름 순서', () => {
    expect(commonUnit(['%', null, '%', 'ms'])).toBe('%');
    expect(commonUnit([null, ' '])).toBeNull();
    const names = metricNames([
      { metrics: [{ name: 'f1' }, { name: 'accuracy' }] },
      { metrics: [{ name: 'accuracy' }] },
      { metrics: [{ name: 'loss' }] },
    ]);
    expect(names).toEqual(['accuracy', 'f1', 'loss']);
  });
});
