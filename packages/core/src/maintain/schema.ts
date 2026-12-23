import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { MaintainState } from '../api/maintain.ts';

/**
 * 「플랫폼 관리」 요청의 테이블. 제품은 자기 스키마 모듈에서 다시 내보낸다
 * (`export { maintainTurn } from '@forgestead/agent-core/maintain/schema.ts'`). 그래야 제품의 마이그레이션에 들어간다.
 */
const time = (name: string) => integer(name, { mode: 'timestamp_ms' });

export const maintainTurn = sqliteTable(
  'maintain_turn',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** 대화 id = 첫 요청의 id. 대화 하나가 Claude 세션 하나다. */
    threadId: integer('thread_id').notNull(),
    question: text('question').notNull(),
    answer: text('answer'),
    state: text('state').$type<MaintainState>().notNull(),
    sessionId: text('session_id'),
    /** 사람이 고른 모델. null 이면 제품 설정의 모델. */
    model: text('model'),
    error: text('error'),
    turns: integer('turns').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    elapsedMs: integer('elapsed_ms').notNull().default(0),
    createdAt: time('created_at').notNull(),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
    updatedAt: time('updated_at').notNull(),
  },
  (t) => [index('idx_maintain_turn_thread').on(t.threadId, t.id), index('idx_maintain_turn_state').on(t.state)],
);

export type MaintainTurn = typeof maintainTurn.$inferSelect;
