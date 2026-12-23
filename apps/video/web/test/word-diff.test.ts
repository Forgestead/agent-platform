import { describe, expect, test } from 'bun:test';

import { sides, wordDiff } from '../src/lib/word-diff.ts';

describe('낱말 단위 글 비교', () => {
  test('같은 글은 한 조각, 빈 글은 조각 없음', () => {
    expect(wordDiff('안녕 하세요', '안녕 하세요')).toEqual([{ kind: 'same', text: '안녕 하세요' }]);
    expect(wordDiff('', '')).toEqual([]);
  });

  test('바뀐 낱말만 빠짐과 새로로', () => {
    expect(wordDiff('오늘은 비가 옵니다', '오늘은 눈이 옵니다')).toEqual([
      { kind: 'same', text: '오늘은 ' },
      { kind: 'del', text: '비가' },
      { kind: 'ins', text: '눈이' },
      { kind: 'same', text: ' 옵니다' },
    ]);
  });

  test('앞에서 빈 글이면 모두 새로, 뒤에서 빈 글이면 모두 빠짐', () => {
    expect(wordDiff('', '새 글')).toEqual([{ kind: 'ins', text: '새 글' }]);
    expect(wordDiff('옛 글', '')).toEqual([{ kind: 'del', text: '옛 글' }]);
  });

  test('이어 붙이면 앞 글과 새 글이 그대로 나온다(줄바꿈 포함)', () => {
    const before = '첫 줄입니다.\n둘째 줄  띄어쓰기 둘.';
    const after = '첫 줄이에요.\n둘째 줄  띄어쓰기 둘.\n셋째 줄';
    expect(sides(wordDiff(before, after))).toEqual({ before, after });
  });

  test('아주 긴 글은 맞추지 않고 통째로 바꾼다', () => {
    const before = Array.from({ length: 600 }, (_, i) => `a${i}`).join(' ');
    const after = Array.from({ length: 600 }, (_, i) => `b${i}`).join(' ');
    expect(wordDiff(before, after)).toEqual([
      { kind: 'del', text: before },
      { kind: 'ins', text: after },
    ]);
  });
});
