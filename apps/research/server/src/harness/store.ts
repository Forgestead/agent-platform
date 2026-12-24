import { and, desc, eq, inArray, ne } from 'drizzle-orm';

import {
  type ApprovalKind,
  type ApprovalOption,
  type Attempt,
  AUTONOMY_BUDGET,
  type BlindValue,
  type Comparison,
  type FollowupView,
  type ManagerMessageView,
  type RecheckItem,
  type ReportIssue,
  type RunKind,
  type RunPurpose,
  type RunView,
  TASK_STATES,
  type TaskState,
  TERMINAL_TASK_STATES,
  type Verdict,
  type WorkerRole,
} from '../api/harness.ts';
import type { ResearchDb } from '../db/open.ts';
import {
  experiment,
  harnessApproval,
  type HarnessApprovalRow,
  harnessBlind,
  type HarnessBlindRow,
  harnessEvidenceCheck,
  harnessFollowup,
  harnessMessage,
  harnessProject,
  type HarnessProjectRow,
  harnessReport,
  type HarnessReportRow,
  harnessRun,
  type HarnessRunRow,
  harnessTask,
  type HarnessTaskRow,
} from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { ClaimTrial } from './claim-status.ts';
import { attemptOf, runView } from './views.ts';

/** 하네스 표 읽기, 쓰기. 바꿀 때마다 기록 알림(`h-*`)을 낸다(화면이 다시 읽는다). */
export class HarnessStore {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;
  readonly #now: () => number;

  constructor(db: ResearchDb, events: RecordEvents, now: () => number = Date.now) {
    this.#db = db;
    this.#events = events;
    this.#now = now;
  }

  // ── 프로젝트 설정

  settings(projectId: number): HarnessProjectRow {
    const row = this.#db.select().from(harnessProject).where(eq(harnessProject.projectId, projectId)).get();
    return row ?? this.#db.insert(harnessProject).values({ projectId }).returning().get();
  }

  updateSettings(projectId: number, patch: Partial<Omit<HarnessProjectRow, 'projectId'>>): HarnessProjectRow {
    this.settings(projectId);
    const row = this.#db.update(harnessProject).set(patch).where(eq(harnessProject.projectId, projectId)).returning().get();
    this.#events.publish(projectId, 'h-project');
    return row as HarnessProjectRow;
  }

  /** 「새 대화」: Manager 세션을 비우고 세대를 하나 늘린다. */
  resetManager(projectId: number): void {
    this.updateSettings(projectId, { managerSessionId: null, managerEpoch: this.settings(projectId).managerEpoch + 1 });
  }

  /** Manager 차례가 끝났을 때의 세션. 도는 사이 「새 대화」를 눌렀으면(세대가 다르면) 저장하지 않는다. */
  saveManagerSession(projectId: number, epoch: number, sessionId: string): void {
    if (this.settings(projectId).managerEpoch === epoch) {
      this.updateSettings(projectId, { managerSessionId: sessionId });
    }
  }

  /** 사람이 메시지를 보내면 Manager 가 스스로 이어 갈 차례를 다시 채운다. */
  refillBudget(projectId: number): void {
    this.updateSettings(projectId, { budgetLeft: AUTONOMY_BUDGET });
  }

  /** 스스로 이어 갈 차례를 하나 쓴다. 남은 것이 없으면 false. */
  spendBudget(projectId: number): boolean {
    const left = this.settings(projectId).budgetLeft;
    if (left <= 0) {
      return false;
    }
    this.updateSettings(projectId, { budgetLeft: left - 1 });
    return true;
  }

  /** 자동 진행을 켠 연구. */
  autoProjects(): number[] {
    return this.#db
      .select({ id: harnessProject.projectId })
      .from(harnessProject)
      .where(eq(harnessProject.auto, 'ON'))
      .all()
      .map((r) => r.id);
  }

  // ── Manager 대화

  addMessage(projectId: number, author: 'user' | 'manager' | 'system', text: string, jobId: number | null = null): ManagerMessageView {
    const row = this.#db.insert(harnessMessage).values({ projectId, author, text, jobId }).returning().get();
    this.#events.publish(projectId, 'h-message', row.id, jobId);
    return { id: row.id, author: row.author, text: row.text, jobId: row.jobId, createdAt: row.createdAt.getTime() };
  }

  /** 사람의 말이나 플랫폼 알림 가운데 마지막 것의 번호. */
  lastNews(projectId: number): number {
    const last = this.#db
      .select({ id: harnessMessage.id })
      .from(harnessMessage)
      .where(and(eq(harnessMessage.projectId, projectId), ne(harnessMessage.author, 'manager')))
      .orderBy(desc(harnessMessage.id))
      .limit(1)
      .get();
    return last?.id ?? 0;
  }

  messages(projectId: number, limit = 200): ManagerMessageView[] {
    return this.#db
      .select()
      .from(harnessMessage)
      .where(eq(harnessMessage.projectId, projectId))
      .orderBy(desc(harnessMessage.id))
      .limit(limit)
      .all()
      .reverse()
      .map((r) => ({ id: r.id, author: r.author, text: r.text, jobId: r.jobId, createdAt: r.createdAt.getTime() }));
  }

  // ── 작업

  createTask(input: {
    projectId: number;
    role: WorkerRole;
    title: string;
    goal: string;
    claims: string[];
    acceptance: string;
    approvalId: number | null;
  }): HarnessTaskRow {
    const row = this.#db.insert(harnessTask).values(input).returning().get();
    this.#events.publish(input.projectId, 'h-task', row.id);
    return row;
  }

  task(id: number): HarnessTaskRow {
    const row = this.#db.select().from(harnessTask).where(eq(harnessTask.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`작업 ${id}이 없습니다.`);
    }
    return row;
  }

  tasks(projectId: number, limit = 100): HarnessTaskRow[] {
    return this.#db.select().from(harnessTask).where(eq(harnessTask.projectId, projectId)).orderBy(desc(harnessTask.id)).limit(limit).all();
  }

  /** 끝나지 않은 작업(모든 프로젝트). 기동 정리가 쓴다. */
  openTasks(): HarnessTaskRow[] {
    const open = TASK_STATES.filter((s) => !TERMINAL_TASK_STATES.includes(s));
    return this.#db.select().from(harnessTask).where(inArray(harnessTask.state, open)).all();
  }

  updateTask(id: number, patch: Partial<Omit<HarnessTaskRow, 'id' | 'projectId' | 'createdAt'>>): HarnessTaskRow {
    const row = this.#db
      .update(harnessTask)
      .set({ ...patch, updatedAt: new Date(this.#now()) })
      .where(eq(harnessTask.id, id))
      .returning()
      .get();
    if (row === undefined) {
      throw new NotFoundError(`작업 ${id}이 없습니다.`);
    }
    this.#events.publish(row.projectId, 'h-task', id);
    return row;
  }

  setState(id: number, state: TaskState, error: string | null = null): HarnessTaskRow {
    return this.updateTask(id, { state, error });
  }

  // ── 검증 보고서

  addReport(input: {
    taskId: number;
    iteration: number;
    verdict: Verdict;
    summary: string;
    issues: ReportIssue[];
    rechecks: RecheckItem[];
    compared: Comparison[];
    jobId: number | null;
  }): HarnessReportRow {
    const row = this.#db.insert(harnessReport).values(input).returning().get();
    this.#events.publish(this.task(input.taskId).projectId, 'h-report', row.id, input.jobId);
    return row;
  }

  reports(taskId: number): HarnessReportRow[] {
    return this.#db.select().from(harnessReport).where(eq(harnessReport.taskId, taskId)).orderBy(harnessReport.id).all();
  }

  latestReport(taskId: number, iteration: number): HarnessReportRow | null {
    return (
      this.#db
        .select()
        .from(harnessReport)
        .where(and(eq(harnessReport.taskId, taskId), eq(harnessReport.iteration, iteration)))
        .orderBy(desc(harnessReport.id))
        .get() ?? null
    );
  }

  /** 결론을 가리고 먼저 계산한 값. */
  addBlind(input: {
    taskId: number;
    iteration: number;
    key: string;
    values: BlindValue[];
    judgement: string;
    blocked: string;
    jobId: number | null;
  }): HarnessBlindRow {
    const row = this.#db.insert(harnessBlind).values(input).returning().get();
    this.#events.publish(this.task(input.taskId).projectId, 'h-report', row.id, input.jobId);
    return row;
  }

  blinds(taskId: number): HarnessBlindRow[] {
    return this.#db.select().from(harnessBlind).where(eq(harnessBlind.taskId, taskId)).orderBy(harnessBlind.id).all();
  }

  latestBlind(taskId: number): HarnessBlindRow | null {
    return this.blinds(taskId).at(-1) ?? null;
  }

  /** 검증을 통과한 근거 항목의 지문을 남긴다. */
  addEvidenceChecks(
    projectId: number,
    items: readonly { readonly evidenceId: string; readonly digest: string }[],
    by: { readonly taskId: number | null; readonly reportId: number | null },
  ): void {
    for (const item of items) {
      this.#db
        .insert(harnessEvidenceCheck)
        .values({ projectId, ...item, ...by })
        .run();
    }
  }

  verifiedDigests(projectId: number): Set<string> {
    const rows = this.#db
      .select({ digest: harnessEvidenceCheck.digest })
      .from(harnessEvidenceCheck)
      .where(eq(harnessEvidenceCheck.projectId, projectId))
      .all();
    return new Set(rows.map((r) => r.digest));
  }

  // ── 승인

  addApproval(input: {
    projectId: number;
    taskId: number | null;
    kind: ApprovalKind;
    title: string;
    reason: string;
    proposal: string;
    claims?: string[];
    options?: ApprovalOption[];
    replaces?: number | null;
  }): HarnessApprovalRow {
    const row = this.#db.insert(harnessApproval).values(input).returning().get();
    this.#events.publish(input.projectId, 'h-approval', row.id);
    return row;
  }

  approval(id: number): HarnessApprovalRow {
    const row = this.#db.select().from(harnessApproval).where(eq(harnessApproval.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`승인 요청 ${id}이 없습니다.`);
    }
    return row;
  }

  approvals(projectId: number, limit = 100): HarnessApprovalRow[] {
    return this.#db
      .select()
      .from(harnessApproval)
      .where(eq(harnessApproval.projectId, projectId))
      .orderBy(desc(harnessApproval.id))
      .limit(limit)
      .all();
  }

  updateApproval(id: number, patch: Partial<Pick<HarnessApprovalRow, 'choice' | 'decidedAt' | 'brief' | 'briefState'>>): void {
    const row = this.#db.update(harnessApproval).set(patch).where(eq(harnessApproval.id, id)).returning().get();
    if (row !== undefined) {
      this.#events.publish(row.projectId, 'h-approval', id);
    }
  }

  decideApproval(id: number, approved: boolean, comment: string | null, choice: number | null = null): HarnessApprovalRow {
    const row = this.#db
      .update(harnessApproval)
      .set({ state: approved ? 'APPROVED' : 'REJECTED', comment, choice, decidedAt: new Date(this.#now()) })
      .where(and(eq(harnessApproval.id, id), eq(harnessApproval.state, 'PENDING')))
      .returning()
      .get();
    if (row === undefined) {
      throw new NotFoundError(`기다리는 승인 요청 ${id}이 없습니다.`);
    }
    this.#events.publish(row.projectId, 'h-approval', id);
    return row;
  }

  // ── 실험 실행

  addRun(input: {
    projectId: number;
    taskId: number | null;
    profile: string;
    params: Record<string, string>;
    command: string[];
    executor: string;
    purpose: RunPurpose;
    kind: RunKind;
    claims: string[];
    criteria: string[];
    runDir: string;
    cwd: string;
    logPath: string;
    total: number | null;
  }): HarnessRunRow {
    const row = this.#db.insert(harnessRun).values(input).returning().get();
    this.#events.publish(input.projectId, 'h-run', row.id);
    return row;
  }

  run(id: number): HarnessRunRow {
    const row = this.#db.select().from(harnessRun).where(eq(harnessRun.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`실험 실행 ${id}이 없습니다.`);
    }
    return row;
  }

  runs(projectId: number, limit = 100): HarnessRunRow[] {
    return this.#db.select().from(harnessRun).where(eq(harnessRun.projectId, projectId)).orderBy(desc(harnessRun.id)).limit(limit).all();
  }

  /** 주장을 시험한 실험(맡은 것과 직접 실행한 것). */
  trials(projectId: number): ClaimTrial[] {
    const mine = this.#db.select().from(experiment).where(eq(experiment.projectId, projectId)).all();
    return [
      ...this.runs(projectId, 10_000).map((r) => ({ claims: r.claims ?? [], judge: r.purpose === 'judge' })),
      ...mine.filter((e) => e.startedAt !== null).map((e) => ({ claims: e.claims ?? [], judge: e.purpose === 'judge' })),
    ];
  }

  /** 그 작업이 돌린 실험 전부(돌린 차례). */
  taskRuns(taskId: number): HarnessRunRow[] {
    return this.#db.select().from(harnessRun).where(eq(harnessRun.taskId, taskId)).orderBy(harnessRun.id).all();
  }

  /** 탐색으로 돌린 실험의 결과 폴더. */
  exploratoryDirs(projectId: number): string[] {
    return this.#db
      .select({ dir: harnessRun.runDir })
      .from(harnessRun)
      .where(and(eq(harnessRun.projectId, projectId), eq(harnessRun.purpose, 'explore')))
      .all()
      .map((r) => r.dir);
  }

  /** 측정 실험의 결과 폴더와 돌린 PC. OS 는 올리면 바뀌므로 보지 않는다. */
  measuredDirs(projectId: number): { dir: string; machine: string }[] {
    return this.runs(projectId, 10_000).flatMap((r) =>
      r.kind !== 'measure' || r.machine === null
        ? []
        : [{ dir: r.runDir, machine: `${r.executor} ${r.machine.cpu ?? '알 수 없는 CPU'} ${r.machine.cores ?? '?'}코어` }],
    );
  }

  /** 화면에 낼 실행. 검증 표시는 그 실행을 돌린 작업의 상태를 따른다. */
  runViews(rows: readonly HarnessRunRow[]): RunView[] {
    const ids = [...new Set(rows.flatMap((r) => (r.taskId === null ? [] : [r.taskId])))];
    const tasks = new Map(
      this.#db
        .select()
        .from(harnessTask)
        .where(inArray(harnessTask.id, ids))
        .all()
        .map((t) => [t.id, t]),
    );
    return rows.map((r) => runView(r, r.taskId === null ? null : (tasks.get(r.taskId) ?? null), this.attempt(r)));
  }

  /** 같은 프로필로 같은 주장을 시험한 횟수. 에이전트의 말이 아니라 기록에서 센다. */
  attempt(run: HarnessRunRow): Attempt {
    return attemptOf(
      run,
      this.#db
        .select()
        .from(harnessRun)
        .where(and(eq(harnessRun.projectId, run.projectId), eq(harnessRun.profile, run.profile)))
        .orderBy(harnessRun.id)
        .all(),
    );
  }

  /** 같은 프로필이 지난번에 걸린 시간(ms). 끝낸 적이 없으면 null. */
  lastDuration(projectId: number, profile: string): number | null {
    const row = this.#db
      .select()
      .from(harnessRun)
      .where(and(eq(harnessRun.projectId, projectId), eq(harnessRun.profile, profile), eq(harnessRun.state, 'DONE')))
      .orderBy(desc(harnessRun.id))
      .limit(1)
      .get();
    return row?.endedAt == null ? null : row.endedAt.getTime() - row.startedAt.getTime();
  }

  activeRuns(): HarnessRunRow[] {
    return this.#db
      .select()
      .from(harnessRun)
      .where(inArray(harnessRun.state, ['STARTING', 'RUNNING']))
      .all();
  }

  updateRun(id: number, patch: Partial<Omit<HarnessRunRow, 'id' | 'projectId'>>): HarnessRunRow {
    const row = this.#db.update(harnessRun).set(patch).where(eq(harnessRun.id, id)).returning().get();
    if (row === undefined) {
      throw new NotFoundError(`실험 실행 ${id}이 없습니다.`);
    }
    this.#events.publish(row.projectId, 'h-run', id);
    return row;
  }

  // ── 후속 후보

  addFollowup(projectId: number, taskId: number | null, title: string, reason: string): FollowupView {
    const row = this.#db.insert(harnessFollowup).values({ projectId, taskId, title, reason }).returning().get();
    this.#events.publish(projectId, 'h-followup', row.id);
    return { id: row.id, taskId: row.taskId, title: row.title, reason: row.reason, createdAt: row.createdAt.getTime() };
  }

  followups(projectId: number): FollowupView[] {
    return this.#db
      .select()
      .from(harnessFollowup)
      .where(eq(harnessFollowup.projectId, projectId))
      .orderBy(desc(harnessFollowup.id))
      .all()
      .map((r) => ({ id: r.id, taskId: r.taskId, title: r.title, reason: r.reason, createdAt: r.createdAt.getTime() }));
  }
}
