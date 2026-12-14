import { describe, expect, test } from 'bun:test';

import { clockTime, spans, timeRange, timecode } from '../src/api/timecode.ts';

describe('타임코드', () => {
  test('1시간 아래는 m:ss, 1시간부터 h:mm:ss', () => {
    expect(timecode(0)).toBe('0:00');
    expect(timecode(5)).toBe('0:05');
    expect(timecode(65)).toBe('1:05');
    expect(timecode(600)).toBe('10:00');
    expect(timecode(3599)).toBe('59:59');
    expect(timecode(3600)).toBe('1:00:00');
    expect(timecode(3725)).toBe('1:02:05');
  });

  test('소수는 0.1초까지 적고, 음수는 0 으로 본다', () => {
    expect(timecode(12.5)).toBe('0:12.5');
    expect(timecode(59.96)).toBe('1:00');
    expect(timecode(0.04)).toBe('0:00');
    expect(timecode(-3)).toBe('0:00');
  });

  test('구간은 0초에서 시작해 차례로 이어 붙인다(누적 합의 부동소수 찌꺼기 없이)', () => {
    expect(spans([{ seconds: 10 }, { seconds: 15 }, { seconds: 35 }])).toEqual([
      { start: 0, end: 10 },
      { start: 10, end: 25 },
      { start: 25, end: 60 },
    ]);
    const tenths = spans([{ seconds: 0.1 }, { seconds: 0.2 }, { seconds: 0.4 }]);
    expect(tenths.map((s) => s.end)).toEqual([0.1, 0.3, 0.7]);
    expect(spans([])).toEqual([]);
  });

  test('구간은 원래 초를 그대로 더하고, 반올림은 적을 때만 한다(마지막 끝이 합계와 같다)', () => {
    // 7.25초 장면 40개: 장면마다 0.1초로 먼저 반올림해 더하면 7.3 x 40 = 4:52 가 되어 합계 4:50 과 어긋났다
    const list = spans(Array.from({ length: 40 }, () => ({ seconds: 7.25 })));
    expect(list[39]!.end).toBe(290);
    expect(timecode(list[39]!.end)).toBe('4:50');
    expect(list[1]).toEqual({ start: 7.25, end: 14.5 });
    expect(timeRange(list[1]!)).toBe('0:07.3~0:14.5');
    // 0.01초 자리도 찌꺼기 없이 이어진다
    expect(spans([{ seconds: 0.01 }, { seconds: 0.02 }, { seconds: 0.07 }]).map((s) => s.end)).toEqual([0.01, 0.03, 0.1]);
  });

  test('구간은 「시작~끝」으로 적는다', () => {
    const [, second, third] = spans([{ seconds: 25 }, { seconds: 15 }, { seconds: 3600 }]);
    expect(timeRange(second!)).toBe('0:25~0:40');
    expect(timeRange(third!)).toBe('0:40~1:00:40');
  });

  test('시:분:초 꼴(장면표 CSV)은 1시간 아래도 시를 적는다', () => {
    expect(clockTime(0)).toBe('0:00:00');
    expect(clockTime(53)).toBe('0:00:53');
    expect(clockTime(238.5)).toBe('0:03:58.5');
    expect(clockTime(3653)).toBe('1:00:53');
    expect(clockTime(36000.04)).toBe('10:00:00');
    expect(clockTime(Number.NaN)).toBe('0:00:00');
  });

  test('숫자가 아닌 값은 0 으로 본다', () => {
    expect(timecode(Number.NaN)).toBe('0:00');
    expect(spans([{ seconds: Number.NaN }, { seconds: 5 }])).toEqual([
      { start: 0, end: 0 },
      { start: 0, end: 5 },
    ]);
  });
});
