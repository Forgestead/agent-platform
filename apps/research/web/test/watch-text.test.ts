import { expect, test } from 'bun:test';

import { lastText, scheduleText } from '../src/screens/literature/watch-text.ts';

test('예약 시각을 짧게 적는다', () => {
  expect(scheduleText({ days: ['THU', 'MON'], runAt: '09:00' })).toBe('월, 목 09:00');
  expect(scheduleText({ days: [], runAt: '21:30' })).toBe('매일 21:30');
});

test('지난번 결과 한마디', () => {
  expect(lastText({ lastRunAt: null, lastStatus: null, lastFound: 0 })).toBeNull();
  expect(lastText({ lastRunAt: 1, lastStatus: 'DONE', lastFound: 0 })).toBe('새 논문 없음');
  expect(lastText({ lastRunAt: 1, lastStatus: 'DONE', lastFound: 3 })).toBe('새 후보 3편');
  expect(lastText({ lastRunAt: 1, lastStatus: 'FAILED', lastFound: 0 })).toBe('실패');
});
