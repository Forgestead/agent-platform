import { buildSearch, type SearchDoc } from '@forgestead/contract/build-search.ts';
import { type SearchResult, searchTerms } from '@forgestead/contract/search.ts';
import { and, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';

import type { Db } from '../db/open.ts';
import { issueSession, researchJob, workspace, workspaceTurn } from '../db/schema.ts';

/** 켜져 있는 기능만 뒤진다(꺼진 기능의 화면은 결과를 열지 못한다). */
export interface SearchScope {
  readonly issues: boolean;
  readonly research: boolean;
  readonly workspaces: boolean;
}

/** 표마다 새것부터 이만큼만 견준다. 흔한 낱말로 답변 본문을 모두 읽지 않게 */
const ROWS_MAX = 200;

/**
 * 통합 화면의 전체 검색: 이슈, 리서치, 작업 공간 대화. 답변 본문이 길고 많아서 먼저 SQLite 가 검색어가 모두 든 행만 고르고,
 * 줄 세우기와 미리 보기는 약속의 `buildSearch` 가 한다.
 */
export function shellSearch(db: Db, scope: SearchScope, query: string): SearchResult {
  const terms = searchTerms(query);
  if (terms.length === 0) {
    return buildSearch(query, []);
  }
  return buildSearch(query, [
    ...(scope.issues ? issues(db, terms) : []),
    ...(scope.research ? asks(db, terms) : []),
    ...(scope.workspaces ? talks(db, terms) : []),
  ]);
}

/** 검색어가 모두 이 칸들 가운데 어딘가에 있는 행. `lower` 는 영문만 바꾸고, 검색어는 이미 소문자다. */
function has(terms: readonly string[], ...columns: readonly (SQLiteColumn | SQL)[]): SQL | undefined {
  const all = sql.join(
    columns.map((c) => sql`coalesce(${c}, '')`),
    sql` || char(10) || `,
  );
  return and(...terms.map((t) => sql`instr(lower(${all}), ${t}) > 0`));
}

function issues(db: Db, terms: readonly string[]): SearchDoc[] {
  const s = issueSession;
  const place = sql<string>`${s.projectPath} || '#' || ${s.issueNumber}`;
  return db
    .select({ id: s.id, title: s.issueTitle, place, design: s.designText, change: s.changeSummary, at: s.updatedAt })
    .from(s)
    .where(has(terms, s.issueTitle, place, s.designText, s.changeSummary))
    .orderBy(desc(s.updatedAt))
    .limit(ROWS_MAX)
    .all()
    .map((r) => ({
      id: `issue-${r.id}`,
      kind: '이슈',
      title: r.title ?? r.place,
      place: r.place,
      href: `/agent#s=${r.id}`,
      at: r.at,
      texts: [r.design, r.change],
    }));
}

/** 질문마다 한 행이라, 대화 하나는 가장 새로 걸린 질문으로 한 번만 보인다. */
function asks(db: Db, terms: readonly string[]): SearchDoc[] {
  const j = researchJob;
  const rows = newest(
    db
      .select({ thread: j.rootId, question: j.question, projects: j.projects, result: j.resultMd, at: j.updatedAt })
      .from(j)
      .where(has(terms, j.question, j.projects, j.resultMd))
      .orderBy(desc(j.id))
      .limit(ROWS_MAX)
      .all(),
  );
  const titles = new Map(
    db
      .select({ id: j.id, question: j.question })
      .from(j)
      .where(
        inArray(
          j.id,
          rows.map((r) => r.thread),
        ),
      )
      .all()
      .map((r) => [r.id, r.question]),
  );
  return rows.map((r) => ({
    id: `ask-${r.thread}`,
    kind: '리서치',
    title: titles.get(r.thread) ?? r.question,
    place: r.projects,
    href: `/research#r=${r.thread}`,
    at: r.at,
    texts: [titles.get(r.thread) === r.question ? null : r.question, r.result],
  }));
}

function talks(db: Db, terms: readonly string[]): SearchDoc[] {
  const t = workspaceTurn;
  const rows = newest(
    db
      .select({ thread: t.threadId, space: t.workspaceId, name: workspace.name, question: t.question, answer: t.answerMd, at: t.updatedAt })
      .from(t)
      .innerJoin(workspace, eq(workspace.id, t.workspaceId))
      .where(has(terms, t.question, workspace.name, t.answerMd))
      .orderBy(desc(t.id))
      .limit(ROWS_MAX)
      .all(),
  );
  const titles = new Map(
    db
      .select({ id: t.id, question: t.question })
      .from(t)
      .where(
        inArray(
          t.id,
          rows.map((r) => r.thread),
        ),
      )
      .all()
      .map((r) => [r.id, r.question]),
  );
  return rows.map((r) => ({
    id: `workspace-${r.space}-${r.thread}`,
    kind: '작업 공간',
    title: titles.get(r.thread) ?? r.question,
    place: r.name,
    href: `/workspace#w=${r.space}&t=${r.thread}`,
    at: r.at,
    texts: [titles.get(r.thread) === r.question ? null : r.question, r.answer],
  }));
}

/** 새것부터 온 행에서 대화마다 첫 행만 */
function newest<T extends { readonly thread: number }>(rows: readonly T[]): T[] {
  const seen = new Set<number>();
  return rows.filter((r) => !seen.has(r.thread) && seen.add(r.thread));
}
