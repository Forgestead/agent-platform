import { expect, test } from 'bun:test';

import { DIFF_MAX_LINES, diffStat, lineDiff } from '../src/screens/chat/diff.ts';

test('바뀐 줄만 빼고 더하고, 같은 줄은 남긴다', () => {
  const d = lineDiff('a\nlr = 1e-3\nc\n', 'a\nlr = 3e-4\nc\nd\n');
  expect(d.map((l) => `${l.op}${l.text}`)).toEqual([' a', '-lr = 1e-3', '+lr = 3e-4', ' c', '+d']);
  expect(diffStat(d)).toEqual({ added: 2, removed: 1 });
});

test('새로 쓴 파일(앞이 빈 글)은 모두 더한 줄, 빈 뒤는 모두 뺀 줄', () => {
  expect(lineDiff('', 'x\ny').map((l) => l.op)).toEqual(['+', '+']);
  expect(lineDiff('x\r\ny', '').map((l) => `${l.op}${l.text}`)).toEqual(['-x', '-y']);
});

test('아주 긴 조각은 세지 않고 통째로 빼고 더한다', () => {
  const big = Array.from({ length: DIFF_MAX_LINES + 1 }, (_, i) => `l${i}`).join('\n');
  const d = lineDiff(big, 'z');
  expect(diffStat(d)).toEqual({ added: 1, removed: DIFF_MAX_LINES + 1 });
});
