import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { ActivityKind } from '../claude/types.ts';

/**
 * 작업 줄의 테이블. 제품은 자기 스키마 모듈에서 다시 내보낸다(`export { job, jobEvent } from '@forgestead/agent-core/jobs/schema.ts'`) —
 * 그래야 `drizzle-kit generate` 가 제품의 마이그레이션에 이 테이블을 넣는다.
 *
 * 형식 규칙은 dev 스키마와 같다: 시각은 밀리초 정수(UTC), id 는 AUTOINCREMENT(지운 행의 번호를 다시 쓰지 않는다 — 화면이 번호로 가리킨다).
 */

/** 지금 시각(밀리초). `unixepoch('subsec')` 는 macOS 의 옛 SQLite(3.39)에 없어 `julianday` 로 잰다(dev 실측). */
const NOW_MS = sql`(cast(round((julianday('now') - 2440587.5) * 86400000) as integer))`;

const time = (name: string) => integer(name, { mode: 'timestamp_ms' });

export const JOB_STATUSES = ['QUEUED', 'RUNNING', 'DONE', 'FAILED', 'ABORTED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** 작업 이벤트 종류: 실행기의 활동(`ActivityKind`) + 작업 줄이 남기는 안내(`INFO`). */
export type JobEventKind = ActivityKind | 'INFO';

export const job = sqliteTable(
  'job',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** 제품이 정하는 묶음(예: 프로젝트 id). */
    scope: text('scope').notNull(),
    /** 처리기를 고르는 종류(예: `ANALYZE`). */
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    status: text('status').$type<JobStatus>().notNull(),
    input: text('input', { mode: 'json' }).$type<unknown>(),
    /** 처리기가 돌려준 값. */
    result: text('result', { mode: 'json' }).$type<unknown>(),
    error: text('error'),
    /** 마지막 Claude 세션(이어 쓰기에 쓴다). */
    sessionId: text('session_id'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
    cacheCreateTokens: integer('cache_create_tokens').notNull().default(0),
    /** 모르면 null. */
    costUsd: real('cost_usd'),
    createdAt: time('created_at').notNull().default(NOW_MS),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
  },
  (t) => [index('idx_job_status').on(t.status, t.id), index('idx_job_scope').on(t.scope, t.id)],
);

export const jobEvent = sqliteTable(
  'job_event',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobId: integer('job_id')
      .notNull()
      .references(() => job.id, { onDelete: 'cascade' }),
    at: time('at').notNull().default(NOW_MS),
    kind: text('kind').$type<JobEventKind>().notNull(),
    /** 한 줄 요약(실행기 활동 글 — 화면 계약). */
    message: text('message').notNull(),
    /** 명령 출력 같은 긴 본문. 실행기의 TOOL 은 도구 id·이름·전체 입력 JSON. */
    detail: text('detail'),
    /** TOOL 과 그 TOOL_RESULT 를 짝짓는 도구 호출 id(실행기 활동만, 그 밖은 null). */
    toolUseId: text('tool_use_id'),
  },
  (t) => [index('idx_job_event_job').on(t.jobId, t.id)],
);

export type Job = typeof job.$inferSelect;
export type JobEventRow = typeof jobEvent.$inferSelect;
