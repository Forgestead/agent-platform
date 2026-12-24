import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type { PassKind, PassState, ReviewResult, SentenceKind, TraceResult } from '../api/paper.ts';
import { project } from './schema.ts';

/** 원고의 표. `schema.ts` 가 다시 내보낸다. 원고 글은 연구 저장소에 있고, 여기에는 지문과 확인한 것만 둔다. */
const time = (name: string) => integer(name, { mode: 'timestamp_ms' });
const projectRef = () =>
  integer('project_id')
    .notNull()
    .references(() => project.id, { onDelete: 'cascade' });

/** 원고를 한 번 훑은 것: 문장과 근거 잇기(trace), 모의 심사(review). */
export const paperPass = sqliteTable(
  'paper_pass',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    kind: text('kind').$type<PassKind>().notNull(),
    state: text('state').$type<PassState>().notNull(),
    /** 본 원고의 커밋과 지문. */
    sha: text('sha').notNull(),
    digest: text('digest').notNull(),
    trace: text('trace', { mode: 'json' }).$type<TraceResult>(),
    review: text('review', { mode: 'json' }).$type<ReviewResult>(),
    createdAt: time('created_at').notNull(),
    endedAt: time('ended_at'),
  },
  (t) => [index('idx_paper_pass_project').on(t.projectId, t.id)],
);

/** 문장 하나를 확인한 것. 같은 문장이면 다시 보지 않는다. */
export const paperCheck = sqliteTable(
  'paper_check',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    digest: text('digest').notNull(),
    kind: text('kind').$type<SentenceKind>().notNull(),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    /** 이은 근거 항목과 그때의 지문. 지문이 달라지면 다시 본다. */
    evidence: text('evidence', { mode: 'json' }).$type<readonly LinkedEvidence[]>().notNull(),
    sources: text('sources', { mode: 'json' }).$type<readonly LinkedSource[]>().notNull(),
    note: text('note').notNull(),
    request: text('request').notNull(),
    passId: integer('pass_id').notNull(),
    createdAt: time('created_at').notNull(),
  },
  (t) => [uniqueIndex('ux_paper_check').on(t.projectId, t.digest)],
);
export interface LinkedEvidence {
  readonly id: string;
  readonly digest: string;
}
export interface LinkedSource {
  readonly referenceId: number;
  readonly quote: string;
  readonly page: number | null;
}

/** 사람이 이유를 적고 넘긴 것. `key` 는 문장의 지문이나 `evidence:<ID>`. */
export const paperAccept = sqliteTable(
  'paper_accept',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    key: text('key').notNull(),
    reason: text('reason').notNull(),
    /** 넘길 때 본 근거의 지문. 달라지면 넘긴 것으로 보지 않는다. */
    basis: text('basis').notNull(),
    createdAt: time('created_at').notNull(),
  },
  (t) => [uniqueIndex('ux_paper_accept').on(t.projectId, t.key)],
);

/** 사람이 확정한 투고본. */
export const paperVersion = sqliteTable(
  'paper_version',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    no: integer('no').notNull(),
    label: text('label').notNull(),
    sha: text('sha').notNull(),
    digest: text('digest').notNull(),
    files: text('files', { mode: 'json' }).$type<string[]>().notNull(),
    createdAt: time('created_at')
      .notNull()
      .default(sql`(cast(round((julianday('now') - 2440587.5) * 86400000) as integer))`),
  },
  (t) => [uniqueIndex('ux_paper_version').on(t.projectId, t.no)],
);

export type PaperPassRow = typeof paperPass.$inferSelect;
export type PaperCheckRow = typeof paperCheck.$inferSelect;
export type PaperAcceptRow = typeof paperAccept.$inferSelect;
export type PaperVersionRow = typeof paperVersion.$inferSelect;
