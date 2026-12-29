import { expect, test } from 'bun:test';

import { SCREEN_DEFS, tabOf } from '../src/lib/router.ts';
import { sectionHref, sectionOf, studySettings } from '../src/screens/settings/sections.ts';

const projects = [{ id: 1 }, { id: 2 }];
const at = (href: string) => sectionOf(new URLSearchParams(href.split('?')[1]), projects, 2);

test('설정은 보고 있던 연구로 열리고, 주소로 다른 연구나 공통 구획을 고른다', () => {
  expect(tabOf('/settings')).toBe('settings');
  expect(at('/settings')).toBe(2);
  expect(at(studySettings(1))).toBe(1);
  expect(at(sectionHref('servers'))).toBe('servers');
  expect(at(sectionHref('backup'))).toBe('backup');
});

test('등록을 해제한 연구나 모르는 구획이면 지금 연구를 보인다', () => {
  expect(at('/settings?study=9')).toBe(2);
  expect(at('/settings?s=none')).toBe(2);
});

test('화면의 단축키는 겹치지 않는다', () => {
  const keys = SCREEN_DEFS.map((s) => s.key).filter((k) => k > 0);
  expect(new Set(keys).size).toBe(keys.length);
});
