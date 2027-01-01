import { describe, expect, test } from 'bun:test';

import { activeFilter, allTags, boardFilters, matches, tagKey } from '../src/lib/board.ts';

const LIST = [{ tags: ['운영체제', 'OS'] }, { tags: ['os'] }, { tags: [] }] as const;

describe('보드 나누기', () => {
  test('태그는 대소문자만 다르면 하나로 모은다', () => {
    expect(allTags(LIST)).toHaveLength(2);
  });

  test('프로젝트가 있는 태그만 수와 함께 보인다', () => {
    const filters = boardFilters(LIST);
    expect(filters).toHaveLength(2);
    expect(filters.find((f) => f.key === tagKey('OS'))?.count).toBe(2);
    expect(filters.find((f) => f.key === tagKey('운영체제'))?.count).toBe(1);
  });

  test('고르지 않으면 모두, 고르면 그것만', () => {
    expect(LIST.filter((p) => matches(p, null))).toHaveLength(3);
    expect(LIST.filter((p) => matches(p, tagKey('OS')))).toHaveLength(2);
  });

  test('저장한 태그가 사라졌으면 전체로 돌아간다', () => {
    expect(activeFilter(boardFilters(LIST), 'tag:없음')).toBeNull();
    expect(activeFilter(boardFilters(LIST), tagKey('OS'))).toBe(tagKey('OS'));
    // 옛 판이 저장한 분류
    expect(activeFilter(boardFilters(LIST), 'cat:LECTURE')).toBeNull();
    expect(activeFilter([], null)).toBeNull();
  });
});
