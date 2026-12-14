import { expect, test } from 'bun:test';

import { readBaseline, savedId, subscribeBaseline, writeBaseline } from '../src/charts/baseline.ts';

test('기준 실험은 프로젝트마다 따로 기억하고, 바꾸면 보는 곳(현황, 실험 탭의 표) 모두에 알린다', () => {
  let calls = 0;
  const off = subscribeBaseline(() => calls++);
  writeBaseline(101, 12);
  expect(readBaseline(101)).toBe(12);
  // 다른 프로젝트의 값을 쓰지 않는다
  expect(readBaseline(102)).toBeNull();
  writeBaseline(102, 30);
  expect(readBaseline(101)).toBe(12);
  expect(readBaseline(102)).toBe(30);
  expect(calls).toBe(2);
  // 지우면 기본(null)으로
  writeBaseline(101, null);
  expect(readBaseline(101)).toBeNull();
  off();
  writeBaseline(102, 31);
  expect(calls).toBe(3);
});

test('저장한 글에서 id 읽기: 양의 정수만', () => {
  expect(savedId('12')).toBe(12);
  expect(savedId(null)).toBeNull();
  expect(savedId('')).toBeNull();
  expect(savedId('0')).toBeNull();
  expect(savedId('-3')).toBeNull();
  expect(savedId('1.5')).toBeNull();
  expect(savedId('abc')).toBeNull();
});
