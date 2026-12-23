import { describe, expect, test } from 'bun:test';

import { CHARS_PER_SECOND, countChars, readingSeconds, timeScript } from '../src/stage/reading-time.ts';

describe('읽는 시간', () => {
  test('한국어 초당 7자, 공백·줄바꿈·탭은 세지 않고 문장부호는 센다', () => {
    expect(CHARS_PER_SECOND).toBe(7);
    expect(countChars('안녕 하세요.\n\t반갑습니다!')).toBe(12);
    expect(readingSeconds('가나다라마바사')).toBe(1);
    expect(readingSeconds('가 나 다 라 마 바 사 아')).toBe(1.1);
    expect(readingSeconds('')).toBe(0);
  });

  test('이모지 같은 서로게이트 쌍은 한 글자', () => {
    expect(countChars('😀가')).toBe(2);
  });

  test('구성마다 읽는 시간과 넘침, 합계', () => {
    const script = timeScript([
      { id: 'intro', name: '도입', seconds: 2, narration: '가'.repeat(14), onScreenText: '제목' },
      { id: 'body', name: '본론', seconds: 2, narration: '가'.repeat(15), onScreenText: '' },
    ]);
    expect(script.sections.map((s) => [s.readingSec, s.overflow])).toEqual([
      [2, false],
      [2.1, true],
    ]);
    expect(script.totalSec).toBe(4);
    expect(script.readingTotalSec).toBe(4.1);
  });
});
