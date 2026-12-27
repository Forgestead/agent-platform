import { describe, expect, test } from 'bun:test';

import { ago, bytes, elapsed, seconds } from '../src/lib/format.ts';
import { SERIES_COUNT, seriesColor } from '../src/ui/SegBar.tsx';

describe('표기', () => {
  test('초는 서버 단계 문서와 같은 꼴로 쓴다', () => {
    expect(seconds(45)).toBe('45초');
    expect(seconds(2.54)).toBe('2.5초');
    expect(seconds(60)).toBe('1분');
    expect(seconds(90)).toBe('1분 30초');
    expect(seconds(70.25)).toBe('1분 10.3초');
  });

  test('크기는 B·KB·MB, MB 가 딱 떨어지면 소수점을 붙이지 않는다', () => {
    expect(bytes(null)).toBe('');
    expect(bytes(512)).toBe('512B');
    expect(bytes(1115)).toBe('1.1KB');
    expect(bytes(200 * 1024)).toBe('200KB');
    expect(bytes(128 * 1024 * 1024)).toBe('128MB');
    expect(bytes(1.5 * 1024 * 1024)).toBe('1.5MB');
  });

  test('지난 시간과 걸린 시간', () => {
    const now = 10_000_000;
    expect(ago(now - 10_000, now)).toBe('방금');
    expect(ago(now - 5 * 60_000, now)).toBe('5분 전');
    expect(ago(now - 3 * 3_600_000, now)).toBe('3시간 전');
    expect(ago(now - 30 * 3_600_000, now)).toBe('어제');
    expect(ago(new Date(2020, 4, 1).getTime(), new Date(2026, 4, 1).getTime())).toBe('2020년 5월 1일');
    expect(elapsed(0, 42_000)).toBe('42초');
    expect(elapsed(0, 72_000)).toBe('1분 12초');
  });
});

describe('범주 색', () => {
  test('8개까지는 정해진 순서로, 넘으면 한 색으로(9번째 색을 만들지 않는다)', () => {
    expect(seriesColor(0, 5)).toBe('var(--series-1)');
    expect(seriesColor(4, 5)).toBe('var(--series-5)');
    expect(seriesColor(SERIES_COUNT - 1, SERIES_COUNT)).toBe('var(--series-8)');
    expect(seriesColor(3, SERIES_COUNT + 1)).toBe('var(--series-1)');
  });
});
