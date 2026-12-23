import { describe, expect, test } from 'bun:test';

import { isLimitText, parseReset } from '../src/usage/limit-text.ts';

/** dev `test/usage.test.ts` 의 「한도 안내 문구」 묶음을 옮긴 것. */
describe('한도 안내 문구', () => {
  test('한도 문구를 알아본다', () => {
    expect(isLimitText("You've hit your session limit · resets 2:20pm (Asia/Seoul)")).toBe(true);
    expect(isLimitText("You've hit your usage limit. Your limit will reset at 9am")).toBe(true);
    expect(isLimitText('Usage limit reached')).toBe(true);
    expect(isLimitText('## 변경 요약\n- 파일 3개 수정')).toBe(false);
    expect(isLimitText(null)).toBe(false);
    // 대상 저장소가 rate limiter 를 다루는 것만으로는 한도가 아니다
    expect(isLimitText('RateLimiter 가 rate limited 응답(429)을 냅니다. rate limit 설정은 config 에 있습니다.')).toBe(false);
  });

  test('초기화 시각: 오늘 또는 내일', () => {
    const seoul = (d: number, h: number, m: number) => new Date(Date.UTC(2026, 10, d, h - 9, m));
    const now = seoul(12, 12, 1);
    expect(parseReset("You've hit your session limit · resets 2:20pm (Asia/Seoul)", now)).toEqual(seoul(12, 14, 20));
    const late = seoul(12, 15, 0);
    // 이미 지난 시각이면 내일
    expect(parseReset('resets 2:20pm (Asia/Seoul)', late)).toEqual(seoul(13, 14, 20));
    expect(parseReset('limit will reset at 9am', late, 'Asia/Seoul')).toEqual(seoul(13, 9, 0));
    expect(parseReset('resets 12am (Asia/Seoul)', late)).toEqual(seoul(13, 0, 0));
    expect(parseReset('resets 12:30pm (Asia/Seoul)', seoul(12, 9, 0))).toEqual(seoul(12, 12, 30));
    expect(parseReset('no time here', now)).toBeNull();
    expect(parseReset(null, now)).toBeNull();
  });

  test('초기화 시각: 다른 시간대, 모르는 시간대', () => {
    const now = new Date(Date.UTC(2026, 10, 12, 10, 0));
    // 뉴욕(11월, UTC-5) 오후 2:20 = UTC 19:20
    expect(parseReset('resets 2:20pm (America/New_York)', now)).toEqual(new Date(Date.UTC(2026, 10, 12, 19, 20)));
    // 모르는 이름이면 기본 시간대
    expect(parseReset('resets 2:20pm (Mars/Olympus)', now, 'UTC')).toEqual(new Date(Date.UTC(2026, 10, 12, 14, 20)));
    expect(parseReset('resets 2:20pm', now, 'UTC')).toEqual(new Date(Date.UTC(2026, 10, 12, 14, 20)));
  });
});
