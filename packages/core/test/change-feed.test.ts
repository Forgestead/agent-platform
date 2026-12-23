import { describe, expect, test } from 'bun:test';

import { ChangeFeed } from '../src/events/change-feed.ts';

describe('알림(ChangeFeed)', () => {
  test('구독자마다 보내고, 그만두면 보내지 않는다', () => {
    const feed = new ChangeFeed<number>('시험');
    const a: number[] = [];
    const b: number[] = [];
    const off = feed.subscribe((n) => a.push(n));
    feed.subscribe((n) => b.push(n));
    feed.publish(1);
    off();
    off();
    feed.publish(2);
    expect([a, b]).toEqual([[1], [1, 2]]);
    expect(feed.size).toBe(1);
  });

  test('던지는 구독자만 빼고 나머지에 계속 보낸다', () => {
    const feed = new ChangeFeed<number>('시험');
    const got: number[] = [];
    feed.subscribe(() => {
      throw new Error('끊긴 연결');
    });
    feed.subscribe((n) => got.push(n));
    feed.publish(1);
    feed.publish(2);
    expect(got).toEqual([1, 2]);
    expect(feed.size).toBe(1);
  });
});
