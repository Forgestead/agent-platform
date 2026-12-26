import { expect, test } from 'bun:test';

import { readinessAdvice, readinessText } from '../src/screens/settings/Readiness.tsx';

test('기록 한 줄: 없음, 부족함, 그대로 넘기지 않음, 기준을 넘음', () => {
  const text = (total: number, asIs: number, known = true) => readinessText({ total, asIs, ready: false }, 10, known);
  expect(text(0, 0)).toBe('기록 없음');
  expect(text(4, 4)).toBe('4건 모두 그대로 넘김 · 6건 더 필요');
  expect(text(10, 8)).toBe('최근 10건 중 2건은 그대로 넘기지 않음');
  expect(text(10, 10)).toBe('최근 10건 모두 그대로 넘김');
  expect(text(10, 10, false)).toBe('최근 10건 모두 그대로 넘김 · 스택을 찾지 못해 추천하지 않음');
});

test('추천은 꺼져 있고 기준을 넘었을 때만 한다', () => {
  expect(readinessAdvice('자동 병합', false, true)).toBe('자동 병합: 켜는 것을 추천합니다.');
  expect(readinessAdvice('자동 병합', false, false)).toBe('자동 병합: 아직 추천하지 않습니다.');
  expect(readinessAdvice('자동 병합', true, false)).toBe('자동 병합: 이미 켜져 있습니다.');
});
