import { expect, test } from 'bun:test';

import { chatModeOf } from '../src/screens/chat/mode.ts';

test('대화 모드: 마지막에 고른 것, 없거나 모르는 값이면 「실행」, Windows(실행 막힘)면 늘 「웹」', () => {
  expect(chatModeOf(null, false)).toBe('RUN');
  expect(chatModeOf('RUN', false)).toBe('RUN');
  expect(chatModeOf('WEB', false)).toBe('WEB');
  expect(chatModeOf('shell', false)).toBe('RUN');
  expect(chatModeOf('RUN', true)).toBe('WEB');
  expect(chatModeOf(null, true)).toBe('WEB');
});
