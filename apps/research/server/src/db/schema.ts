import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type { AutoMode, RunPurpose } from '../api/harness.ts';
import type {
  AddedBy,
  AxisCoverage,
  CandidateState,
  ClaimCheck,
  Closed,
  CompareAxis,
  CompareBasis,
  Evidence,
  ExperimentCheck,
  ExperimentPlan,
  ExperimentStatus,
  FindingSource,
  LiteratureRunState,
  MetricValue,
  OverlapCheck,
  PaperAnalysis,
  PaperPage,
  PlanPaper,
  Positioning,
  ReferenceStatus,
  Relation,
  Reproduction,
  RunInfo,
  Stage,
  TodoOrigin,
  Verdict,
  VerdictBy,
} from '../api/research.ts';

/**
 * DB 스키마(설계 5.6). 시각은 밀리초 정수(UTC), id 는 AUTOINCREMENT(지운 행의 번호를 다시 쓰지 않는다 — 화면이 번호로 가리킨다).
 * 작업 줄의 표(`job`, `job_event`, `job_queue_pause`)는 core 것을 다시 내보낸다 — 그래야 `bun run db:generate` 가 마이그레이션에 넣는다.
 * 고친 뒤에는 `bun run db:generate <이름>` 으로 마이그레이션을 만든다.
 */
export { job, jobEvent, jobQueuePause } from '@forgestead/agent-core/jobs/schema.ts';
// 「플랫폼 관리」 창의 요청(core)
export { maintainTurn } from '@forgestead/agent-core/maintain/schema.ts';
// 연구 하네스의 표(harness-schema.ts)
export * from './harness-schema.ts';
// 원고의 표(paper-schema.ts)
export * from './paper-schema.ts';
// 「새 연구 시작하기」의 진행(setup-schema.ts)
export * from './setup-schema.ts';
// 투고의 표(submission-schema.ts)
export * from './submission-schema.ts';

/** 지금 시각(밀리초). `unixepoch('subsec')` 는 macOS 의 옛 SQLite(3.39)에 없어 `julianday` 로 잰다(core 와 같다). */
const NOW_MS = sql`(cast(round((julianday('now') - 2440587.5) * 86400000) as integer))`;
const time = (name: string) => integer(name, { mode: 'timestamp_ms' });
const created = () => time('created_at').notNull().default(NOW_MS);
const projectRef = () =>
  integer('project_id')
    .notNull()
    .references(() => project.id, { onDelete: 'cascade' });
/** 그 기록을 남긴 작업(사람이 남겼으면 null). 대화의 「이번에 남긴 기록」과 활동 타임라인이 쓴다. */
const jobRef = () => integer('job_id');

/** 연구 프로젝트 = 사용자가 등록한 연구 폴더 하나. */
export const project = sqliteTable('project', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  /** 링크를 푼 실제 경로. */
  root: text('root').notNull().unique(),
  stage: text('stage').$type<Stage>().notNull().default('TOPIC'),
  /** RESEARCH.md 의 「연구 질문」 한 줄. */
  question: text('question'),
  positioning: text('positioning', { mode: 'json' }).$type<Positioning>(),
  /** 마지막 「방향 점검」. */
  claimCheck: text('claim_check', { mode: 'json' }).$type<ClaimCheck>(),
  /** 비교표의 열(`set_comparison_axes`). 비교 전이면 null. */
  compareAxes: text('compare_axes', { mode: 'json' }).$type<CompareAxis[]>(),
  /** 닫은 연구면 그 까닭. `auto` 는 닫기 전의 자동 진행(다시 열 때 되돌린다). */
  closed: text('closed', { mode: 'json' }).$type<Closed & { readonly auto: AutoMode }>(),
  /** 대화(`CHAT`)가 이어 쓰는 세션. */
  chatSessionId: text('chat_session_id'),
  /**
   * 「새 대화」 세대: 누를 때마다 1 늘린다. 대화는 시작할 때의 세대와 같을 때만 세션을 저장한다
   * (시작 세션이 null 이어도 도는 사이 누른 「새 대화」를 가려낼 수 있게).
   */
  chatEpoch: integer('chat_epoch').notNull().default(0),
  /** `EXP_RUN` 샌드박스의 허용 도메인. null 이면 기본 목록. */
  allowedDomains: text('allowed_domains', { mode: 'json' }).$type<string[]>(),
  /** 샌드박스 셸이 더 읽을 홈 경로(`~/…` 꼴, `cleanShellReadPaths` 로 고른 것). null 이면 없음. */
  shellReadPaths: text('shell_read_paths', { mode: 'json' }).$type<string[]>(),
  createdAt: created(),
});

export const reference = sqliteTable(
  'reference',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    /** 노트 파일 이름과 bib 인용 키. 프로젝트 안에서 겹치지 않는다. */
    key: text('key').notNull(),
    /** 프로젝트 폴더 기준 PDF 경로(`references/…`). 링크만이면 null. */
    file: text('file'),
    title: text('title').notNull(),
    authors: text('authors', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    year: integer('year'),
    venue: text('venue'),
    url: text('url'),
    /** 검색이 남긴 초록 요약. PDF 를 받지 못한 문헌은 이것으로 비교한다. */
    summary: text('summary'),
    analysis: text('analysis', { mode: 'json' }).$type<PaperAnalysis>(),
    bibtex: text('bibtex'),
    status: text('status').$type<ReferenceStatus>().notNull(),
    addedBy: text('added_by').$type<AddedBy>().notNull(),
    /** 화면에 보일 이유(링크만으로 넣은 까닭, 분석 실패). */
    note: text('note'),
    /** 내 메모(사람이 서재에서 적는다, 0.8.0). */
    memo: text('memo'),
    createdAt: created(),
  },
  (t) => [uniqueIndex('ux_reference_key').on(t.projectId, t.key)],
);

/** PDF 에서 쪽마다 뽑은 본문. 저작물이라 연구 폴더에 쓰지 않고 여기에만 둔다. */
export const paperText = sqliteTable('paper_text', {
  referenceId: integer('reference_id')
    .primaryKey()
    .references(() => reference.id, { onDelete: 'cascade' }),
  /** 뽑은 방법과 PDF 의 표시(크기, 수정 시각). 지금 PDF 와 다르면 다시 뽑는다. */
  source: text('source').notNull(),
  /** 읽지 못했으면 빈 목록이고 이유는 `note`. */
  pages: text('pages', { mode: 'json' }).$type<PaperPage[]>().notNull(),
  note: text('note'),
  createdAt: created(),
});

export const candidate = sqliteTable(
  'candidate',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    title: text('title').notNull(),
    authors: text('authors', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    year: integer('year'),
    venue: text('venue'),
    url: text('url').notNull(),
    pdfUrl: text('pdf_url'),
    summary: text('summary').notNull(),
    reason: text('reason').notNull(),
    relevance: integer('relevance').notNull(),
    state: text('state').$type<CandidateState>().notNull().default('PENDING'),
    /** 「추가」로 만든 참고 문헌. */
    referenceId: integer('reference_id'),
    jobId: jobRef(),
    /** 이 후보를 마지막으로 남긴 작업(있던 후보와 합쳤을 때도 바뀐다). */
    seenJobId: integer('seen_job_id'),
    createdAt: created(),
  },
  (t) => [index('idx_candidate_project').on(t.projectId, t.state)],
);

export const comparison = sqliteTable('comparison', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  projectId: projectRef(),
  /** 참고 문헌마다 하나. 다시 비교하면 덮어쓴다. */
  referenceId: integer('reference_id')
    .notNull()
    .unique()
    .references(() => reference.id, { onDelete: 'cascade' }),
  relation: text('relation').$type<Relation>().notNull(),
  similarities: text('similarities', { mode: 'json' }).$type<string[]>().notNull(),
  differences: text('differences', { mode: 'json' }).$type<string[]>().notNull(),
  opportunities: text('opportunities', { mode: 'json' }).$type<string[]>().notNull(),
  relevance: integer('relevance').notNull(),
  /** 아래 여섯은 0.19.0 에 더했다. 그 전 기록은 overlap 이 null 이고, 다시 비교할 대상이 된다. */
  overlap: integer('overlap'),
  theme: text('theme'),
  gist: text('gist'),
  /** 0.22.0 전 기록만 갖는다. 그 뒤는 `evidence` 에 있다. 읽을 때는 `record/evidence.ts` 의 `evidenceOf`. */
  supports: text('supports', { mode: 'json' }).$type<string[]>(),
  evidence: text('evidence', { mode: 'json' }).$type<Evidence[]>(),
  overlapCheck: text('overlap_check', { mode: 'json' }).$type<OverlapCheck>(),
  verifiedAt: time('verified_at'),
  /** 검증할 때의 PDF(크기와 수정 시각). 파일이 바뀌면 다시 검증한다. */
  verifiedSource: text('verified_source'),
  coverage: text('coverage', { mode: 'json' }).$type<AxisCoverage[]>(),
  basis: text('basis').$type<CompareBasis>().notNull().default('FULL_TEXT'),
  jobId: jobRef(),
  createdAt: created(),
});

export const experiment = sqliteTable(
  'experiment',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    /** 프로젝트 안 번호(폴더 이름의 3자리). */
    no: integer('no').notNull(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    hypothesis: text('hypothesis').notNull(),
    plan: text('plan', { mode: 'json' }).$type<ExperimentPlan>().notNull(),
    /** 계획이 참고한 논문. 0.22.0 전 기록은 null. */
    papers: text('papers', { mode: 'json' }).$type<PlanPaper[]>(),
    /** 이 실험이 받치는 주장(H). 0.24.0 전 기록은 null. */
    claims: text('claims', { mode: 'json' }).$type<string[]>(),
    /** 실행을 시작할 때 정해진 목적. 이어진 주장마다 확정된 기준이 있으면 판정, 아니면 탐색. */
    purpose: text('purpose').$type<RunPurpose>(),
    criteria: text('criteria', { mode: 'json' }).$type<string[]>(),
    status: text('status').$type<ExperimentStatus>().notNull(),
    /** 계획 -> 실행 -> 재계획이 이어 쓰는 세션. */
    sessionId: text('session_id'),
    metrics: text('metrics', { mode: 'json' }).$type<MetricValue[]>(),
    /** 프로젝트 폴더 기준 상대 경로(예: `experiments/001-x/fig.png`). */
    artifacts: text('artifacts', { mode: 'json' }).$type<string[]>(),
    conclusion: text('conclusion'),
    /** 가설 판정(0.7.0). 결과 기록 전이거나 0.7.0 전에 끝난 실험은 null. */
    verdict: text('verdict').$type<Verdict>(),
    verdictBy: text('verdict_by').$type<VerdictBy>(),
    /** 다른 세션이 결과 파일에서 다시 계산한 것. 검증하지 않았으면 null. */
    checked: text('checked', { mode: 'json' }).$type<ExperimentCheck>(),
    /** 재현 정보(Claude 가 결과와 함께 남긴 명령, 환경, 시드). */
    reproduction: text('reproduction', { mode: 'json' }).$type<Reproduction>(),
    /** 서버가 실행을 시작할 때 잰 git 커밋과 OS. */
    runInfo: text('run_info', { mode: 'json' }).$type<RunInfo>(),
    /** 내 메모(사람이 실험 상세에서 적는다, 0.8.0). */
    memo: text('memo'),
    /** 계획을 남긴 작업, 실행한 작업. */
    jobId: jobRef(),
    runJobId: integer('run_job_id'),
    createdAt: created(),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
  },
  (t) => [uniqueIndex('ux_experiment_no').on(t.projectId, t.no)],
);

export const finding = sqliteTable(
  'finding',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    text: text('text').notNull(),
    sourceKind: text('source_kind').$type<FindingSource>().notNull(),
    /** 참고 문헌 id, 실험 id, 대화 작업 id(글로). 모르면 null. */
    sourceId: text('source_id'),
    jobId: jobRef(),
    createdAt: created(),
  },
  (t) => [index('idx_finding_project').on(t.projectId, t.id)],
);

export const todo = sqliteTable(
  'todo',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    text: text('text').notNull(),
    done: integer('done', { mode: 'boolean' }).notNull().default(false),
    origin: text('origin').$type<TodoOrigin>().notNull(),
    jobId: jobRef(),
    createdAt: created(),
    doneAt: time('done_at'),
  },
  (t) => [index('idx_todo_project').on(t.projectId, t.done)],
);

/** 새 논문 자동 검색(프로젝트마다 하나, `watch/paper-watch.ts`). */
export const paperWatch = sqliteTable('paper_watch', {
  projectId: projectRef().primaryKey(),
  keywords: text('keywords', { mode: 'json' }).$type<string[]>().notNull(),
  /** 쉼표 구분 요일 키. 빈 글이면 매일. */
  days: text('days').notNull(),
  /** `HH:mm`, 이 PC 의 시간대. */
  runAt: text('run_at').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull(),
  lastRunAt: time('last_run_at'),
  lastJobId: jobRef(),
  /** 접수하지 못한 이유. 접수하면 지운다. */
  lastError: text('last_error'),
  updatedAt: time('updated_at').notNull().default(NOW_MS),
});

/** 「선행연구 찾기」 한 번(`reference/literature-run.ts`). 재시작해도 이어 가도록 단계를 적어 둔다. */
export const literatureRun = sqliteTable(
  'literature_run',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: projectRef(),
    state: text('state').$type<LiteratureRunState>().notNull(),
    searchJobId: integer('search_job_id').notNull(),
    compareJobId: integer('compare_job_id'),
    /** 이번에 서재에 넣은(또는 이미 있던) 참고 문헌. */
    referenceIds: text('reference_ids', { mode: 'json' })
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'`),
    held: integer('held').notNull().default(0),
    error: text('error'),
    createdAt: created(),
    finishedAt: time('finished_at'),
  },
  (t) => [index('idx_literature_run_project').on(t.projectId, t.id)],
);

/** 키-값 설정. */
export const setting = sqliteTable('setting', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: time('updated_at').notNull().default(NOW_MS),
});

export type ProjectRow = typeof project.$inferSelect;
export type ReferenceRow = typeof reference.$inferSelect;
export type PaperTextRow = typeof paperText.$inferSelect;
export type CandidateRow = typeof candidate.$inferSelect;
export type ComparisonRow = typeof comparison.$inferSelect;
export type ExperimentRow = typeof experiment.$inferSelect;
export type FindingRow = typeof finding.$inferSelect;
export type TodoRow = typeof todo.$inferSelect;
export type PaperWatchRow = typeof paperWatch.$inferSelect;
export type LiteratureRunRow = typeof literatureRun.$inferSelect;
