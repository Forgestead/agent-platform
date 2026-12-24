import { parseSearch } from '@forgestead/contract/parse.ts';
import type { SearchResult } from '@forgestead/contract/search.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import { type AppDatabase, openMemoryDatabase } from '../src/db/open.ts';
import { issueSession, researchJob, workspace, workspaceTurn } from '../src/db/schema.ts';
import { type SearchScope, shellSearch } from '../src/shell/search.ts';

const ALL: SearchScope = { issues: true, research: true, workspaces: true };
let database: AppDatabase;
beforeEach(() => {
  database = openMemoryDatabase();
});
afterEach(() => database.close());

function search(q: string, scope: SearchScope = ALL): SearchResult {
  const parsed = parseSearch(shellSearch(database.db, scope, q));
  if (!parsed.ok) {
    throw new Error(parsed.problems.join('\n'));
  }
  return parsed.value;
}
const seen = (r: SearchResult) => r.hits.map((h) => [h.kind, h.title, h.place, h.href]);

function seed(): void {
  const { db } = database;
  db.insert(issueSession)
    .values([
      {
        projectPath: 'acme/shop',
        issueNumber: 12,
        issueTitle: 'Login 버튼이 안 눌림',
        state: 'DONE',
        designText: '## 설계\n이벤트를 고친다',
      },
      { projectPath: 'acme/api', issueNumber: 3, issueTitle: null, state: 'NEW', changeSummary: '100% 할인을 막는다' },
    ])
    .run();
  const ask = { projects: 'acme/shop', state: 'DONE' };
  db.insert(researchJob)
    .values([
      { ...ask, rootId: 1, question: '결제 흐름 정리', resultMd: '토큰은 login 에서 만든다' },
      { ...ask, rootId: 1, parentId: 1, question: '그러면 login 은?', resultMd: '세션을 쓴다' },
    ])
    .run();
  db.insert(workspace).values({ name: '블로그', path: '/tmp/blog' }).run();
  const turn = { workspaceId: 1, state: 'DONE' };
  db.insert(workspaceTurn)
    .values([
      { ...turn, threadId: 1, question: '글 목록 만들기', answerMd: '만들었습니다' },
      { ...turn, threadId: 1, question: '다듬기', answerMd: 'LOGIN 링크도 넣었습니다' },
    ])
    .run();
}

test('이슈, 리서치, 작업 공간을 찾고 대화 하나는 한 번만 보인다', () => {
  seed();
  const found = search('login');
  expect(found.total).toBe(3);
  expect(seen(found)[0]).toEqual(['이슈', 'Login 버튼이 안 눌림', 'acme/shop#12', '/agent#s=1']);
  expect(seen(found).slice(1).sort()).toEqual([
    ['리서치', '결제 흐름 정리', 'acme/shop', '/research#r=1'],
    ['작업 공간', '글 목록 만들기', '블로그', '/workspace#w=1&t=1'],
  ]);
  expect(found.hits.find((h) => h.kind === '리서치')?.snippet).toBe('그러면 login 은?');
});

test('이슈 번호와 저장소로도 찾고, % 와 _ 는 글자 그대로 본다', () => {
  seed();
  expect(seen(search('shop#12')).map((h) => h[0])).toEqual(['이슈']);
  expect(seen(search('100%'))).toEqual([['이슈', 'acme/api#3', 'acme/api#3', '/agent#s=2']]);
  expect(search('l_gin').total).toBe(0);
});

test('꺼진 기능은 뒤지지 않는다', () => {
  seed();
  expect(seen(search('login', { ...ALL, issues: false, workspaces: false })).map((h) => h[0])).toEqual(['리서치']);
  expect(search('l').total).toBe(0);
});
