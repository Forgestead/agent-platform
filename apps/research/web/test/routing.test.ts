import type { ChatTurn, ReferenceView } from '@api/views.ts';
import { describe, expect, test } from 'bun:test';

import { hrefOf, literatureTab, queryId, splitProject, tabOf, TABS } from '../src/lib/router.ts';
import { dividerFlags } from '../src/screens/chat/Chat.tsx';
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

  test('Alt+숫자는 1~5', () => {
    expect(TABS.map((t) => t.key)).toEqual([1, 2, 3, 4, 5]);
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
    expect(recordHref('add_todo')).toBe('/');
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

describe('대화 구분선', () => {
  const turn = (jobId: number, sessionId: string | null): ChatTurn =>
    ({
      jobId,
      mode: 'RUN',
      sessionId,
      message: '',
      status: 'DONE',
      answer: null,
      error: null,
      createdAt: 0,
      finishedAt: null,
      records: {},
      files: [],
      commands: [],
    }) as ChatTurn;

  test('세션이 바뀐 곳에 긋는다', () => {
    expect(dividerFlags([turn(1, 'a'), turn(2, 'a'), turn(3, 'b'), turn(4, null), turn(5, 'b')], null)).toEqual([
      false,
      false,
      true,
      false,
      false,
    ]);
  });

  test('「새 대화」를 누른 바로 다음에도 긋는다', () => {
    expect(dividerFlags([turn(1, 'a'), turn(2, null)], 1)).toEqual([false, true]);
  });
});
