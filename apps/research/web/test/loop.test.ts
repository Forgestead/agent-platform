import type { LoopView } from '@api/harness.ts';
import { expect, test } from 'bun:test';

import { canRunOnce, loopBadge } from '../src/lib/loop.ts';

const base: LoopView = {
  mode: 'ON',
  dailyRounds: 5,
  usedToday: 0,
  hours: null,
  measureHours: null,
  current: null,
  hold: null,
  next: [],
  recent: [],
  heldClaims: [],
  activeRuns: 0,
};

test('자동 진행 배지와 한 번 더: 쉬는 이유가 있을 때만, 사용량 한도는 넘기지 못한다', () => {
  expect(loopBadge({ ...base, mode: 'OFF' }).label).toBe('꺼짐');
  expect(loopBadge({ ...base, mode: 'PAUSED' }).label).toBe('일시정지');
  expect(loopBadge(base).label).toBe('진행 중');
  const rest = { ...base, hold: { kind: 'limit', text: '' } } as const;
  expect(loopBadge(rest).label).toBe('대기 중');
  expect(
    [base, rest, { ...rest, hold: { kind: 'usage', text: '' } } as const, { ...rest, mode: 'PAUSED' } as const].map(canRunOnce),
  ).toEqual([false, true, false, false]);
});
