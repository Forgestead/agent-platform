import { expect, test } from 'bun:test';

import { dayList, isDue, nextRun, type Timetable } from '../src/platform/timetable.ts';

/** 이 PC 의 시간대로 2026-11-<day>. 2026-11-16 은 월요일. */
const at = (day: number, hour: number, min = 0) => new Date(2026, 10, day, hour, min);
const table = (more: Partial<Timetable> = {}): Timetable => ({
  enabled: true,
  runAt: '09:00',
  days: 'MON',
  lastRunAt: null,
  updatedAt: at(10, 8),
  ...more,
});

test('정한 요일의 시각이 지나면 한 번. 놓친 것은 같은 날만 따라잡는다', () => {
  expect(isDue(table(), at(16, 8, 59))).toBe(false);
  expect(isDue(table(), at(16, 15))).toBe(true);
  expect(isDue(table(), at(17, 9))).toBe(false);
  expect(isDue(table({ lastRunAt: at(16, 9) }), at(16, 9, 1))).toBe(false);
  expect(isDue(table({ days: null }), at(17, 9))).toBe(true);
  // 오후에 고친 것이 곧바로 돌지 않는다
  expect(isDue(table({ updatedAt: at(16, 14) }), at(16, 14, 1))).toBe(false);
  expect(isDue(table({ enabled: false }), at(16, 10))).toBe(false);
});

test('다음 시각과 요일 목록', () => {
  expect(nextRun(table({ lastRunAt: at(16, 9) }), at(16, 10))).toEqual(at(23, 9));
  expect(nextRun(table({ enabled: false }), at(16, 10))).toBeNull();
  expect(dayList('mon, FRI,mon,X')).toEqual(['MON', 'FRI']);
});
