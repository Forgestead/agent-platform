import { expect, test } from 'vitest';

import { Cache } from '../src/index';

test('넣은 것을 꺼내고, 시간이 지나면 없다', () => {
  let now = 0;
  const cache = new Cache<string, number>({ max: 2, ttlMs: 10, now: () => now });
  cache.set('a', 1);
  expect(cache.get('a')).toBe(1);
  now = 10;
  expect(cache.get('a')).toBeUndefined();
});

test('상한을 넘으면 먼저 넣은 것을 버린다', () => {
  const cache = new Cache<string, number>({ max: 2, ttlMs: 10 });
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  expect(cache.get('a')).toBeUndefined();
  expect(cache.size).toBe(2);
});
