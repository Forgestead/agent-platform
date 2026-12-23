import { CATEGORIES, CATEGORY_LABELS } from '@api/stage-data.ts';
import type { ProjectSummary } from '@api/types.ts';

/** 보드를 나누어 보는 계산(순수 함수, `test/board.test.ts`): 분류와 태그마다 하나씩, 한 번에 하나만 고른다. */
type Tagged = Pick<ProjectSummary, 'category' | 'tags'>;

export interface BoardFilter {
  /** `cat:LECTURE`, `tag:운영체제`(소문자). 저장소에도 이 값을 둔다. */
  readonly key: string;
  readonly label: string;
  readonly count: number;
}

export function tagKey(tag: string): string {
  return `tag:${tag.toLowerCase()}`;
}

/** 모든 프로젝트의 태그(대소문자만 다르면 하나로, 가나다순). */
export function allTags(list: readonly Tagged[]): string[] {
  const seen = new Map<string, string>();
  for (const tag of list.flatMap((p) => p.tags)) {
    if (!seen.has(tag.toLowerCase())) {
      seen.set(tag.toLowerCase(), tag);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'ko'));
}

export function matches(p: Tagged, key: string | null): boolean {
  return key === null || key === `cat:${p.category}` || p.tags.some((t) => tagKey(t) === key);
}

/** 고를 수 있는 것: 프로젝트가 있는 분류 다음에 태그. */
export function boardFilters(list: readonly Tagged[]): BoardFilter[] {
  return [
    ...CATEGORIES.map((c) => ({ key: `cat:${c}`, label: CATEGORY_LABELS[c] })),
    ...allTags(list).map((t) => ({ key: tagKey(t), label: `#${t}` })),
  ]
    .map((f) => ({ ...f, count: list.filter((p) => matches(p, f.key)).length }))
    .filter((f) => f.count > 0);
}

/** 저장해 둔 고름이 아직 있으면 그대로, 태그가 사라졌으면 전체(null). */
export function activeFilter(filters: readonly BoardFilter[], saved: string | null): string | null {
  return filters.some((f) => f.key === saved) ? saved : null;
}
