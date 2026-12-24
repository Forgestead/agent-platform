import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import {
  type ApprovalKind,
  type ApprovalOption,
  type ApprovalState,
  type AuditConcern,
  type AuditFacts,
  type AuditState,
  type AutoMode,
  type BlindValue,
  type BriefState,
  type ClaimResult,
  type Comparison,
  DEFAULT_DAILY_ROUNDS,
  type Disturbance,
  type GateBrief,
  type HandoffState,
  type HourRange,
  type MachineState,
  type RecheckItem,
  type ReportIssue,
  type RoleModels,
  type RoundOutcome,
  type RoundState,
  type RunKind,
  type RunPurpose,
  type RunState,
  type RunWait,
  type ServerCheck,
  type Submission,
  type TaskState,
  type Verdict,
  type WorkerRole,
} from '../api/harness.ts';
import type { Alternative, DecisionSource } from '../api/study.ts';
import type { ClaimMark } from '../harness/loop-progress.ts';
import { project } from './schema.ts';

/**
 * 연구 하네스의 표. `schema.ts` 가 다시 내보낸다(그래야 `db:generate` 가 본다). 시각은 밀리초 정수(UTC).
 */
const NOW_MS = sql`(cast(round((julianday('now') - 2440587.5) * 86400000) as integer))`;
const time = (name: string) => integer(name, { mode: 'timestamp_ms' });
const created = () => time('created_at').notNull().default(NOW_MS);
const projectRef = () =>
  integer('project_id')
    .notNull()
    .references(() => project.id, { onDelete: 'cascade' });

/** 프로젝트마다 하나: 하네스 설정과 Manager 세션. */
export const harnessProject = sqliteTable('harness_project', {
  projectId: integer('project_id')
    .primaryKey()
    .references(() => project.id, { onDelete: 'cascade' }),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  managerSessionId: text('manager_session_id'),
  /** 「새 대화」 세대. Manager 가 도는 사이 누르면 달라져 그 세션을 저장하지 않는다(대화의 `chatEpoch` 와 같다). */
  managerEpoch: integer('manager_epoch').notNull().default(0),
  /** 검증을 넘은 PR 을 CI 통과 뒤 스스로 병합한다. */
  autoMerge: integer('auto_merge', { mode: 'boolean' }).notNull().default(true),
  /** 실험 실행 위치: `local` 또는 `ssh:<호스트>:<원격 저장소 경로>`. */
  executor: text('executor').notNull().default('local'),
  /** 사람 메시지 뒤 Manager 가 스스로 이어 갈 수 있는 남은 차례. */
  budgetLeft: integer('budget_left').notNull().default(0),
  /** 자동 진행. */
  auto: text('auto').$type<AutoMode>().notNull().default('OFF'),
  dailyRounds: integer('daily_rounds').notNull().default(DEFAULT_DAILY_ROUNDS),
  /** 스스로 일을 고르는 시간대와 측정 실험을 시작하는 시간대. null 이면 하루 종일. */
  hours: text('hours', { mode: 'json' }).$type<HourRange>(),
  measureHours: text('measure_hours', { mode: 'json' }).$type<HourRange>(),
  /** 역할별 모델. */
  models: text('models', { mode: 'json' }).$type<RoleModels>(),
});

/** Manager 대화 기록(사람, Manager, 플랫폼 알림). */
export const harnessMessage = sqliteTable(
  'harness_message',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    author: text('author').$type<'user' | 'manager' | 'system'>().notNull(),
    text: text('text').notNull(),
    jobId: integer('job_id'),
    createdAt: created(),
  },
  (t) => [index('idx_harness_message_project').on(t.projectId, t.id)],
);

/** 작업 하나 = 작업 브랜치 하나 = PR 하나. */
export const harnessTask = sqliteTable(
  'harness_task',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    role: text('role').$type<WorkerRole>().notNull(),
    title: text('title').notNull(),
    goal: text('goal').notNull(),
    claims: text('claims', { mode: 'json' }).$type<string[]>().notNull(),
    acceptance: text('acceptance').notNull(),
    state: text('state').$type<TaskState>().notNull().default('QUEUED'),
    branch: text('branch'),
    worktree: text('worktree'),
    baseSha: text('base_sha'),
    headSha: text('head_sha'),
    /** 수정 차례 수(처음 작업은 0). */
    iteration: integer('iteration').notNull().default(0),
    submission: text('submission', { mode: 'json' }).$type<Submission>(),
    /** 작업자 세션(수정 차례가 이어 쓴다). */
    sessionId: text('session_id'),
    /** 보호 파일 변경을 허락한 승인. */
    approvalId: integer('approval_id'),
    prNumber: integer('pr_number'),
    prUrl: text('pr_url'),
    error: text('error'),
    /** 작업 트리를 치울 때 옮겨 둔 원시 결과의 폴더(git 에 없는 것). */
    kept: text('kept'),
    /** 서버를 다시 시작해 이어서 한 횟수. */
    restarts: integer('restarts').notNull().default(0),
    createdAt: created(),
    updatedAt: time('updated_at').notNull().default(NOW_MS),
  },
  (t) => [index('idx_harness_task_project').on(t.projectId, t.id), index('idx_harness_task_state').on(t.state)],
);

/** 검증 보고서. 검증 에이전트가 `file_report` 로 남기고 서버가 저장한다(검증 에이전트는 커밋하지 않는다). */
export const harnessReport = sqliteTable(
  'harness_report',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    taskId: integer('task_id')
      .notNull()
      .references(() => harnessTask.id, { onDelete: 'cascade' }),
    iteration: integer('iteration').notNull(),
    verdict: text('verdict').$type<Verdict>().notNull(),
    summary: text('summary').notNull(),
    issues: text('issues', { mode: 'json' }).$type<ReportIssue[]>().notNull(),
    rechecks: text('rechecks', { mode: 'json' }).$type<RecheckItem[]>().notNull(),
    /** 먼저 계산한 값과의 비교. 0.23.0 전의 보고서는 null. */
    compared: text('compared', { mode: 'json' }).$type<Comparison[]>(),
    jobId: integer('job_id'),
    createdAt: created(),
  },
  (t) => [index('idx_harness_report_task').on(t.taskId, t.id)],
);

/** 결론을 가린 검증이 원시 결과에서 먼저 계산한 값. 제출과 비교하기 전에 남겨 나중에 맞추지 못하게 한다. */
export const harnessBlind = sqliteTable(
  'harness_blind',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    taskId: integer('task_id')
      .notNull()
      .references(() => harnessTask.id, { onDelete: 'cascade' }),
    iteration: integer('iteration').notNull(),
    /** 계산에 쓴 원시 결과의 지문. */
    key: text('key').notNull(),
    values: text('values', { mode: 'json' }).$type<BlindValue[]>().notNull(),
    judgement: text('judgement').notNull(),
    blocked: text('blocked').notNull(),
    jobId: integer('job_id'),
    createdAt: created(),
  },
  (t) => [index('idx_harness_blind_task').on(t.taskId, t.id)],
);

/** 검증을 통과한 근거 항목. 지문이 지금 문서의 항목과 같을 때만 검증된 것이다. */
export const harnessEvidenceCheck = sqliteTable(
  'harness_evidence_check',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    evidenceId: text('evidence_id').notNull(),
    digest: text('digest').notNull(),
    taskId: integer('task_id'),
    reportId: integer('report_id'),
    createdAt: created(),
  },
  (t) => [index('idx_harness_evidence_check_project').on(t.projectId, t.digest)],
);

/** 사람 승인 요청. 상태를 바꾸는 것은 화면의 사람 요청뿐이다(에이전트 도구에는 없다). */
export const harnessApproval = sqliteTable(
  'harness_approval',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    taskId: integer('task_id'),
    kind: text('kind').$type<ApprovalKind>().notNull(),
    title: text('title').notNull(),
    reason: text('reason').notNull(),
    /** 바꿀 내용(제안 문장이나 diff). */
    proposal: text('proposal').notNull(),
    state: text('state').$type<ApprovalState>().notNull().default('PENDING'),
    comment: text('comment'),
    /** 이 결정이 걸린 주장. */
    claims: text('claims', { mode: 'json' }).$type<string[]>(),
    options: text('options', { mode: 'json' }).$type<ApprovalOption[]>(),
    choice: integer('choice'),
    /** 관문의 확인 자료. */
    brief: text('brief', { mode: 'json' }).$type<GateBrief>(),
    briefState: text('brief_state').$type<BriefState>(),
    /** 승인하면 뒤집히는 앞의 결정. */
    replaces: integer('replaces'),
    createdAt: created(),
    decidedAt: time('decided_at'),
  },
  (t) => [index('idx_harness_approval_project').on(t.projectId, t.state)],
);

/** 실험 실행 하나(프로필 + 인자). */
export const harnessRun = sqliteTable(
  'harness_run',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    taskId: integer('task_id'),
    profile: text('profile').notNull(),
    params: text('params', { mode: 'json' }).$type<Record<string, string>>().notNull(),
    command: text('command', { mode: 'json' }).$type<string[]>().notNull(),
    executor: text('executor').notNull(),
    /** 판정용인가 탐색용인가. 0.23.0 전의 실행은 null. */
    purpose: text('purpose').$type<RunPurpose>(),
    /** 이 실험이 받치는 주장과 그것을 판정하는 기준. */
    claims: text('claims', { mode: 'json' }).$type<string[]>(),
    criteria: text('criteria', { mode: 'json' }).$type<string[]>(),
    /** 측정 실험인가 계산 실험인가. 0.24.0 전의 실행은 null. */
    kind: text('kind').$type<RunKind>(),
    /** 시작하기를 기다리는 까닭(시작하면 null). */
    wait: text('wait', { mode: 'json' }).$type<RunWait>(),
    /** 시작할 때 그 PC 의 상태. */
    machine: text('machine', { mode: 'json' }).$type<MachineState>(),
    disturbances: text('disturbances', { mode: 'json' }).$type<Disturbance[]>(),
    state: text('state').$type<RunState>().notNull().default('STARTING'),
    /** 결과 폴더(저장소 기준 상대 경로). */
    runDir: text('run_dir').notNull(),
    /** 실행한 작업 폴더(작업 트리의 절대 경로). */
    cwd: text('cwd').notNull(),
    logPath: text('log_path').notNull(),
    exitCode: integer('exit_code'),
    error: text('error'),
    done: integer('done').notNull().default(0),
    total: integer('total'),
    startedAt: created(),
    endedAt: time('ended_at'),
  },
  (t) => [index('idx_harness_run_project').on(t.projectId, t.id)],
);

/** 실험을 돌릴 서버(모든 연구가 함께 쓴다). 비밀번호는 두지 않는다. */
export const experimentServer = sqliteTable('experiment_server', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  /** SSH 접속 주소(`~/.ssh/config` 의 이름이나 `사용자@호스트`). */
  host: text('host').notNull(),
  checked: text('checked', { mode: 'json' }).$type<ServerCheck>(),
  createdAt: created(),
});

/** 후속 후보(범위 대장에 아직 넣지 않은 것). Manager 가 남기고 사람이 본다. */
export const harnessFollowup = sqliteTable(
  'harness_followup',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    taskId: integer('task_id'),
    title: text('title').notNull(),
    reason: text('reason').notNull(),
    createdAt: created(),
  },
  (t) => [index('idx_harness_followup_project').on(t.projectId, t.id)],
);

/** 자동 진행의 한 바퀴: 고르기, 작업, 검증, 진전 판단. */
export const harnessRound = sqliteTable(
  'harness_round',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    no: integer('no').notNull(),
    trigger: text('trigger').$type<'auto' | 'user'>().notNull(),
    state: text('state').$type<RoundState>().notNull(),
    reason: text('reason').notNull().default(''),
    next: text('next', { mode: 'json' }).$type<string[]>().notNull(),
    claims: text('claims', { mode: 'json' }).$type<string[]>().notNull(),
    taskIds: text('task_ids', { mode: 'json' }).$type<number[]>().notNull(),
    /** 시작할 때 주장마다의 기록. 끝났을 때와 견줘 진전을 본다. */
    before: text('before', { mode: 'json' }).$type<Record<string, ClaimMark>>(),
    results: text('results', { mode: 'json' }).$type<Record<string, ClaimResult>>(),
    outcome: text('outcome').$type<RoundOutcome>(),
    /** 할 일이 없어 쉴 때까지 본 마지막 알림. 그 뒤에 새 알림이 오면 다시 고른다. */
    seen: integer('seen'),
    startedAt: time('started_at').notNull(),
    endedAt: time('ended_at'),
  },
  (t) => [index('idx_harness_round_project').on(t.projectId, t.id)],
);

/** 자동 진행의 점검 한 번. 사실은 서버가 세고 의견은 점검 에이전트가 적는다. */
export const harnessAudit = sqliteTable(
  'harness_audit',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    state: text('state').$type<AuditState>().notNull().default('RUNNING'),
    facts: text('facts', { mode: 'json' }).$type<AuditFacts>().notNull(),
    summary: text('summary').notNull().default(''),
    concerns: text('concerns', { mode: 'json' }).$type<AuditConcern[]>().notNull(),
    createdAt: time('created_at').notNull(),
    endedAt: time('ended_at'),
  },
  (t) => [index('idx_harness_audit_project').on(t.projectId, t.id)],
);

/** 사람이 현황을 마지막으로 본 때. 「지난번 이후」가 그때와 지금을 견준다. */
export const harnessVisit = sqliteTable('harness_visit', {
  projectId: integer('project_id')
    .primaryKey()
    .references(() => project.id, { onDelete: 'cascade' }),
  seenAt: time('seen_at').notNull(),
  /** 견주는 기준 시각과 그때의 주장별 기록. */
  sinceAt: time('since_at').notNull(),
  before: text('before', { mode: 'json' }).$type<Record<string, ClaimMark>>().notNull(),
  /** 마지막으로 본 때의 기록(다음에 오면 기준이 된다). */
  latest: text('latest', { mode: 'json' }).$type<Record<string, ClaimMark>>().notNull(),
});

/** 무엇을, 왜, 어떤 길을 버리고 정했는가. 지우지 않고, 뒤집으면 새 결정에 잇는다. */
export const harnessDecision = sqliteTable(
  'harness_decision',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    title: text('title').notNull(),
    outcome: text('outcome').notNull(),
    reason: text('reason').notNull(),
    alternatives: text('alternatives', { mode: 'json' }).$type<Alternative[]>().notNull(),
    claims: text('claims', { mode: 'json' }).$type<string[]>().notNull(),
    source: text('source').$type<DecisionSource>().notNull(),
    approvalId: integer('approval_id'),
    taskId: integer('task_id'),
    jobId: integer('job_id'),
    replacedBy: integer('replaced_by'),
    createdAt: time('created_at').notNull(),
  },
  (t) => [index('idx_harness_decision_project').on(t.projectId, t.id)],
);

/** 주장별 기록이 바뀐 때마다의 모습. 일지와 달마다의 요약이 이것으로 언제 바뀌었는지 안다. */
export const harnessMark = sqliteTable(
  'harness_mark',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    marks: text('marks', { mode: 'json' }).$type<Record<string, ClaimMark>>().notNull(),
    createdAt: time('created_at').notNull(),
  },
  (t) => [index('idx_harness_mark_project').on(t.projectId, t.id)],
);

/** 대화에서 나와 진행 에이전트에게 넘긴 할 일. 답이 끝나면 저절로 넘어간다. */
export const harnessHandoff = sqliteTable(
  'harness_handoff',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    /** 제안한 대화 차례. */
    jobId: integer('job_id').notNull(),
    title: text('title').notNull(),
    brief: text('brief').notNull(),
    reason: text('reason').notNull(),
    state: text('state').$type<HandoffState>().notNull().default('SUGGESTED'),
    /** 맡긴 글과 그 글이 들어간 Manager 대화. */
    sentText: text('sent_text'),
    messageId: integer('message_id'),
    createdAt: created(),
    decidedAt: time('decided_at'),
  },
  (t) => [index('idx_harness_handoff_project').on(t.projectId, t.id)],
);

export type HarnessDecisionRow = typeof harnessDecision.$inferSelect;
export type HarnessMarkRow = typeof harnessMark.$inferSelect;
export type HarnessAuditRow = typeof harnessAudit.$inferSelect;
export type HarnessVisitRow = typeof harnessVisit.$inferSelect;
export type HarnessRoundRow = typeof harnessRound.$inferSelect;
export type ExperimentServerRow = typeof experimentServer.$inferSelect;
export type HarnessHandoffRow = typeof harnessHandoff.$inferSelect;
export type HarnessProjectRow = typeof harnessProject.$inferSelect;
export type HarnessTaskRow = typeof harnessTask.$inferSelect;
export type HarnessBlindRow = typeof harnessBlind.$inferSelect;
export type HarnessReportRow = typeof harnessReport.$inferSelect;
export type HarnessApprovalRow = typeof harnessApproval.$inferSelect;
export type HarnessRunRow = typeof harnessRun.$inferSelect;
export type HarnessMessageRow = typeof harnessMessage.$inferSelect;
export type HarnessFollowupRow = typeof harnessFollowup.$inferSelect;
