import { beforeEach, expect, test } from 'vitest';

import { Cache } from '../src/index';

let now = 0;
const make = (max: number) => new Cache<string, number>({ max, ttlMs: 100, now: () => now });
beforeEach(() => {
  now = 0;
});

test('읽은 것은 나중에 버린다', () => {
  const cache = make(2);
  cache.set('a', 1);
  cache.set('b', 2);
  expect(cache.get('a')).toBe(1);
  cache.set('c', 3);
  expect(cache.get('a')).toBe(1);
  expect(cache.get('b')).toBeUndefined();
  expect(cache.get('c')).toBe(3);
});

test('있는 키의 값을 바꿔도 다른 값은 남고, 바꾼 것이 가장 최근이 된다', () => {
  const cache = make(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('a', 10);
  expect(cache.size).toBe(2);
  cache.set('c', 3);
  expect(cache.get('a')).toBe(10);
  expect(cache.get('b')).toBeUndefined();
});

test('자리가 모자라면 시간이 지난 것부터 버린다', () => {
  const cache = make(2);
  cache.set('old', 1);
  now = 60;
  cache.set('live', 2);
  now = 90;
  expect(cache.get('old')).toBe(1); // 더 최근에 읽었지만 곧 끝난다
  now = 110;
  cache.set('new', 3);
  expect(cache.get('live')).toBe(2);
  expect(cache.get('new')).toBe(3);
  expect(cache.get('old')).toBeUndefined();
});

test('읽어도 유효 시간은 늘지 않고, 다시 넣으면 새로 센다', () => {
  const cache = make(2);
  cache.set('a', 1);
  cache.set('b', 1);
  now = 90;
  cache.get('a');
  cache.set('b', 2);
  now = 100;
  expect(cache.get('a')).toBeUndefined();
  expect(cache.get('b')).toBe(2);
});

test('size 는 쓸 수 있는 것만 센다', () => {
  const cache = make(3);
  cache.set('a', 1);
  now = 50;
  cache.set('b', 2);
  expect(cache.size).toBe(2);
  now = 100;
  expect(cache.size).toBe(1);
  now = 150;
  expect(cache.size).toBe(0);
});
