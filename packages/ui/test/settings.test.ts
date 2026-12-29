import { expect, test } from 'bun:test';

import { sectionIn } from '../src/settings/sections.ts';

test('주소의 #s= 로 설정 구획을 고르고, 없거나 모르는 값이면 첫 구획이다', () => {
  const ids = ['auto', 'voice', 'youtube'] as const;
  expect(sectionIn(ids, '#s=voice')).toBe('voice');
  expect(sectionIn(ids, '#s=youtube&p=1')).toBe('youtube');
  expect(sectionIn(ids, '')).toBe('auto');
  expect(sectionIn(ids, '#s=none')).toBe('auto');
});
