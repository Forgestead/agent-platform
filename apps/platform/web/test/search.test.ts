import { expect, test } from 'bun:test';

import { isSearchKey, pieces, searchHref } from '../src/lib/search.ts';

test('검색어가 있는 조각을 가린다: 대소문자, 풀어 쓴 한글, 겹치는 검색어', () => {
  const hits = (text: string, terms: string[]) =>
    pieces(text, terms)
      .filter((p) => p.hit)
      .map((p) => p.text);
  expect(pieces('새 Login 버튼', ['login'])).toEqual([
    { text: '새 ', hit: false },
    { text: 'Login', hit: true },
    { text: ' 버튼', hit: false },
  ]);
  expect(hits('로그인 자료'.normalize('NFD'), ['로그인'])).toEqual(['로그인']);
  expect(hits('배치크기', ['배치', '치크기'])).toEqual(['배치크기']);
  expect(pieces('', ['a'])).toEqual([]);
  expect(hits('İ login', ['login'])).toEqual([]);
});

test('검색 글쇠: 맥은 ⌘K, 그 밖은 Ctrl+K. 한글 자판에서도 자리로 안다', () => {
  const key = (over: Partial<KeyboardEvent>) =>
    ({
      key: 'k',
      code: 'KeyK',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      isComposing: false,
      ...over,
    }) as KeyboardEvent;
  expect(isSearchKey(key({ metaKey: true, key: 'ㅏ' }), true)).toBe(true);
  expect(isSearchKey(key({ ctrlKey: true }), true)).toBe(false);
  expect(isSearchKey(key({ ctrlKey: true }), false)).toBe(true);
  expect(isSearchKey(key({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
  expect(isSearchKey(key({}), false)).toBe(false);
});

test('검색어는 주소에 남는다', () => {
  expect([searchHref('  '), searchHref(' a&b ')]).toEqual(['/search', '/search?q=a%26b']);
});
