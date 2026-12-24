import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { ClaimProposal, DirectionDraft, SetupBrief, SetupReview } from '../api/setup.ts';
import { project } from './schema.ts';

/** 「새 연구 시작하기」의 진행(프로젝트마다 하나, `setup/`). `schema.ts` 가 다시 내보낸다. */
const NOW_MS = sql`(cast(round((julianday('now') - 2440587.5) * 86400000) as integer))`;

export const researchSetup = sqliteTable('research_setup', {
  projectId: integer('project_id')
    .primaryKey()
    .references(() => project.id, { onDelete: 'cascade' }),
  brief: text('brief', { mode: 'json' }).$type<SetupBrief>(),
  proposal: text('proposal', { mode: 'json' }).$type<ClaimProposal>(),
  /** 연구자가 고른 주장 한 문장. 이것이 있어야 기준 문서 초안으로 넘어간다. */
  claim: text('claim'),
  draft: text('draft', { mode: 'json' }).$type<DirectionDraft>(),
  /** 후보와 초안이 이어 쓰는 세션. */
  sessionId: text('session_id'),
  /** 마지막으로 후보나 초안을 남긴 작업. 기록 없이 끝난 작업을 가려낸다. */
  recordedJobId: integer('recorded_job_id'),
  /** 후보나 초안의 반대 검토. `of` 가 {@link recordedJobId} 와 다르면 지난 것이다. */
  review: text('review', { mode: 'json' }).$type<SetupReview>(),
  error: text('error'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(NOW_MS),
  /** 후보나 초안이 나온 때(확인할 일의 시각). */
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(NOW_MS),
  /** 기준 문서를 만들어 커밋한 때. */
  doneAt: integer('done_at', { mode: 'timestamp_ms' }),
});

export type ResearchSetupRow = typeof researchSetup.$inferSelect;
