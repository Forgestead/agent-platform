import type { ReferenceView } from '@api/views.ts';
import { describe, expect, test } from 'bun:test';

import { hrefOf, literatureTab, movedHref, queryId, splitProject, tabOf, TABS } from '../src/lib/router.ts';
import { suggestKeywords } from '../src/screens/literature/Search.tsx';
import { recordHref, recordItems } from '../src/ui/bits.tsx';

describe('router', () => {
  test('경로 -> 탭', () => {
    expect(tabOf('/')).toBe('overview');
    expect(tabOf('/literature')).toBe('literature');
    expect(tabOf('/experiments/')).toBe('experiments');
    expect(tabOf('/chat')).toBe('chat');
    expect(tabOf('/nowhere')).toBe('overview');
  });

  test('탭과 쿼리 -> 주소(빈 값은 뺀다)', () => {
    expect(hrefOf('overview')).toBe('/');
    expect(hrefOf('literature', { tab: 'library', ref: 3 })).toBe('/literature?tab=library&ref=3');
    expect(hrefOf('experiments', { id: null })).toBe('/experiments');
  });

  test('문헌의 하위 탭: 기본은 한눈에, 문헌만 가리킨 링크는 서재', () => {
    const tab = (q: string) => literatureTab(new URLSearchParams(q));
    expect(tab('')).toBe('compare');
    expect(tab('ref=3')).toBe('library');
    expect(tab('tab=compare&ref=3')).toBe('compare');
    expect(tab('tab=search')).toBe('search');
    expect(tab('tab=nope')).toBe('compare');
  });

  test('Alt+숫자는 1~4', () => {
    expect(TABS.map((t) => t.key)).toEqual([1, 2, 3, 4]);
  });

  test('없앤 연구실의 옛 주소는 새 자리로 바꾼다(이미 나간 알림과 푸시)', () => {
    expect(movedHref('/lab', '')).toBe('/');
    expect(movedHref('/lab/', '?task=3')).toBe('/?task=3');
    expect(movedHref('/lab', '?run=2')).toBe('/experiments?run=2');
    expect(movedHref('/lab', '?task=x')).toBe('/');
    expect(movedHref('/chat', '?job=3')).toBeNull();
    expect(movedHref('/', '?task=3')).toBeNull();
  });

  test('쿼리의 양의 정수', () => {
    expect(queryId(new URLSearchParams('id=5'), 'id')).toBe(5);
    expect(queryId(new URLSearchParams('id=0'), 'id')).toBeNull();
    expect(queryId(new URLSearchParams('id=x'), 'id')).toBeNull();
    expect(queryId(new URLSearchParams(''), 'id')).toBeNull();
  });

  test('밖에서 온 링크의 프로젝트는 읽고 주소에서 뺀다', () => {
    expect(splitProject('?project=2&id=5')).toEqual({ projectId: 2, search: '?id=5' });
    expect(splitProject('?project=x')).toEqual({ projectId: null, search: '' });
    expect(splitProject('?tab=a%20b')).toEqual({ projectId: null, search: '?tab=a%20b' });
  });
});

describe('기록 칩', () => {
  test('라벨 순서대로, 0 은 빼고, 모르는 도구는 뒤에', () => {
    const items = recordItems({ add_todo: 2, record_finding: 1, zz_unknown: 1, save_comparison: 0 });
    expect(items.map((i) => i.label)).toEqual(['발견', '할 일', 'zz_unknown']);
  });

  test('기록이 보이는 곳', () => {
    expect(recordHref('save_paper_analysis')).toBe('/literature?tab=library');
    expect(recordHref('save_positioning')).toBe('/literature?tab=compare');
    expect(recordHref('add_candidate')).toBe('/literature?tab=search');
    expect(recordHref('record_experiment_result')).toBe('/experiments');
    // 할 일은 접혀 있고 발견은 일지에 있다. 요약만 열면 보이지 않는다
    expect(recordHref('add_todo')).toBe('/?show=todos');
    expect(recordHref('record_finding')).toBe('/?view=journal');
  });
});

describe('검색 키워드 제안', () => {
  const ref = (keywords: string[]): ReferenceView => ({ analysis: { keywords } }) as unknown as ReferenceView;
  test('많이 나온 것부터, 고른 것은 빼고', () => {
    const refs = [ref(['transformer', 'attention']), ref(['Attention', 'vision']), ref(['attention'])];
    expect(suggestKeywords(refs, [])).toEqual(['attention', 'Attention', 'transformer', 'vision']);
    expect(suggestKeywords(refs, ['ATTENTION'])).toEqual(['transformer', 'vision']);
  });
});
