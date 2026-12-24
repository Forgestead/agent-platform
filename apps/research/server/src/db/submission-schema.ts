import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type { ChangedSentence, CommentNeed, LetterState } from '../api/review.ts';
import type { FormCheck, StepId, SubmissionResult, VenueKind, VenueLimits, VenueReading, VenueRule } from '../api/submission.ts';
import { paperVersion } from './paper-schema.ts';
import { project } from './schema.ts';

/** 투고의 표. `schema.ts` 가 다시 내보낸다. 규정은 투고처의 공고에서 읽은 것이고, 플랫폼이 미리 아는 규정은 없다. */
const time = (name: string) => integer(name, { mode: 'timestamp_ms' });
const projectRef = () =>
  integer('project_id')
    .notNull()
    .references(() => project.id, { onDelete: 'cascade' });
const versionRef = () =>
  integer('version_id')
    .notNull()
    .references(() => paperVersion.id, { onDelete: 'cascade' });

export const venue = sqliteTable(
  'venue',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    name: text('name').notNull(),
    url: text('url').notNull(),
    notice: text('notice').notNull(),
    kind: text('kind').$type<VenueKind>(),
    reading: text('reading').$type<VenueReading>().notNull(),
    /** 읽기를 마지막으로 시작한 시각(실패해도 남는다). */
    triedAt: time('tried_at').notNull(),
    checkedAt: time('checked_at'),
    deadline: text('deadline'),
    deadlineNote: text('deadline_note').notNull().default(''),
    /** 사람이 적은 마감일이면 다시 읽어도 바꾸지 않는다. */
    deadlineFixed: integer('deadline_fixed', { mode: 'boolean' }).notNull().default(false),
    rules: text('rules', { mode: 'json' }).$type<readonly VenueRule[]>().notNull(),
    limits: text('limits', { mode: 'json' }).$type<VenueLimits>().notNull(),
    missing: text('missing', { mode: 'json' }).$type<readonly string[]>().notNull(),
    changes: text('changes', { mode: 'json' }).$type<readonly string[]>().notNull(),
    /** 늦었다고 이미 알린 단계. */
    lateTold: text('late_told', { mode: 'json' }).$type<readonly StepId[]>().notNull(),
    createdAt: time('created_at').notNull(),
  },
  (t) => [index('idx_venue_project').on(t.projectId, t.id)],
);

/** 투고본 하나를 투고처 하나의 규정에 맞춰 본 것. */
export const venueForm = sqliteTable(
  'venue_form',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    venueId: integer('venue_id')
      .notNull()
      .references(() => venue.id, { onDelete: 'cascade' }),
    versionId: versionRef(),
    state: text('state').$type<VenueReading>().notNull(),
    checks: text('checks', { mode: 'json' }).$type<readonly FormCheck[]>().notNull(),
    createdAt: time('created_at').notNull(),
    endedAt: time('ended_at'),
  },
  (t) => [index('idx_venue_form').on(t.venueId, t.id)],
);

/** 사람이 낸 기록. 플랫폼은 제출하지 않는다. */
export const submission = sqliteTable(
  'submission',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    venueId: integer('venue_id')
      .notNull()
      .references(() => venue.id, { onDelete: 'cascade' }),
    versionId: versionRef(),
    on: text('submitted_on').notNull(),
    result: text('result').$type<SubmissionResult>(),
    decidedOn: text('decided_on'),
    note: text('note').notNull().default(''),
    /** 받은 심사평. 연구 저장소에는 올리지 않는다. */
    letter: text('letter').notNull().default(''),
    reading: text('reading').$type<LetterState>(),
    leftover: text('leftover', { mode: 'json' }).$type<readonly string[]>().notNull().default([]),
    answering: text('answering').$type<LetterState>(),
    createdAt: time('created_at').notNull(),
  },
  (t) => [index('idx_submission_project').on(t.projectId, t.id)],
);

/** 심사 의견 하나. */
export const reviewComment = sqliteTable(
  'review_comment',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    submissionId: integer('submission_id')
      .notNull()
      .references(() => submission.id, { onDelete: 'cascade' }),
    no: integer('no').notNull(),
    reviewer: text('reviewer').notNull(),
    quote: text('quote').notNull(),
    ask: text('ask').notNull(),
    major: integer('major', { mode: 'boolean' }).notNull(),
    need: text('need').$type<CommentNeed>().notNull(),
    /** 이 의견 때문에 맡긴 작업. */
    taskIds: text('task_ids', { mode: 'json' }).$type<readonly number[]>().notNull(),
    answer: text('answer').notNull().default(''),
    changes: text('changes', { mode: 'json' }).$type<readonly ChangedSentence[]>().notNull(),
    left: text('left_note').notNull().default(''),
    /** 답변에 있지만 원고와 근거에서 찾지 못한 수. */
    unknown: text('unknown_numbers', { mode: 'json' }).$type<readonly string[]>().notNull(),
    answeredAt: time('answered_at'),
    confirmedAt: time('confirmed_at'),
  },
  (t) => [index('idx_review_comment').on(t.submissionId, t.no)],
);

/** 어느 일에 어느 모델을 썼는가. AI 활용 고지에 쓴다. */
export const agentUse = sqliteTable(
  'agent_use',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    /** 역할(`writer`)이나 작업 종류(`COMPARE`). */
    use: text('use').notNull(),
    model: text('model').notNull(),
    runs: integer('runs').notNull(),
    firstAt: time('first_at').notNull(),
    lastAt: time('last_at').notNull(),
  },
  (t) => [uniqueIndex('ux_agent_use').on(t.projectId, t.use, t.model)],
);

export type VenueRow = typeof venue.$inferSelect;
export type VenueFormRow = typeof venueForm.$inferSelect;
export type SubmissionRow = typeof submission.$inferSelect;
export type ReviewCommentRow = typeof reviewComment.$inferSelect;
export type AgentUseRow = typeof agentUse.$inferSelect;
