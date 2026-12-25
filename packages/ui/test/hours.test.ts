import { expect, test } from 'bun:test';

import { withHour } from '../src/hours.ts';

test('시작과 끝이 같아지면 다른 쪽을 한 시간 옮긴다', () => {
  expect(withHour({ from: 22, to: 7 }, 'from', 7)).toEqual({ from: 7, to: 8 });
  expect(withHour({ from: 0, to: 7 }, 'to', 0)).toEqual({ from: 23, to: 0 });
  expect(withHour({ from: 22, to: 7 }, 'to', 6)).toEqual({ from: 22, to: 6 });
});
