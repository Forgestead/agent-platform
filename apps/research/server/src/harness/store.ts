import { and, desc, eq, inArray } from 'drizzle-orm';

import {
  APPROVAL_KIND_LABELS,
  type ApprovalKind,
  type ApprovalView,
  AUTONOMY_BUDGET,
  type FollowupView,
  type ManagerMessageView,
  type RecheckItem,
  type ReportIssue,
  type ReportView,
  RUN_STATE_LABELS,
  type RunState,
  type RunView,
  type Submission,
  TASK_STATE_LABELS,
  TASK_STATES,
  type TaskState,
  type TaskView,
  TERMINAL_TASK_STATES,
  type Verdict,
  type WorkerRole,
} from '../api/harness.ts';
import type { ResearchDb } from '../db/open.ts';
import {
  harnessApproval,
  type HarnessApprovalRow,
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

  // ── Manager 대화

  addMessage(projectId: number, author: 'user' | 'manager' | 'system', text: string, jobId: number | null = null): ManagerMessageView {
    const row = this.#db.insert(harnessMessage).values({ projectId, author, text, jobId }).returning().get();
    this.#events.publish(projectId, 'h-message', row.id, jobId);
    return { id: row.id, author: row.author, text: row.text, jobId: row.jobId, createdAt: row.createdAt.getTime() };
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
      throw new NotFoundError(`작업 ${id} 이 없습니다.`);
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
      throw new NotFoundError(`작업 ${id} 이 없습니다.`);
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

  // ── 승인

  addApproval(input: {
    projectId: number;
    taskId: number | null;
    kind: ApprovalKind;
    title: string;
    reason: string;
    proposal: string;
  }): HarnessApprovalRow {
    const row = this.#db.insert(harnessApproval).values(input).returning().get();
    this.#events.publish(input.projectId, 'h-approval', row.id);
    return row;
  }

  approval(id: number): HarnessApprovalRow {
    const row = this.#db.select().from(harnessApproval).where(eq(harnessApproval.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`승인 요청 ${id} 이 없습니다.`);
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

  decideApproval(id: number, approved: boolean, comment: string | null): HarnessApprovalRow {
    const row = this.#db
      .update(harnessApproval)
      .set({ state: approved ? 'APPROVED' : 'REJECTED', comment, decidedAt: new Date(this.#now()) })
      .where(and(eq(harnessApproval.id, id), eq(harnessApproval.state, 'PENDING')))
      .returning()
      .get();
    if (row === undefined) {
      throw new NotFoundError(`기다리는 승인 요청 ${id} 이 없습니다.`);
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
      throw new NotFoundError(`실험 실행 ${id} 이 없습니다.`);
    }
    return row;
  }

  runs(projectId: number, limit = 100): HarnessRunRow[] {
    return this.#db.select().from(harnessRun).where(eq(harnessRun.projectId, projectId)).orderBy(desc(harnessRun.id)).limit(limit).all();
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
      throw new NotFoundError(`실험 실행 ${id} 이 없습니다.`);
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

// ── 응답 모양

export function taskView(r: HarnessTaskRow): TaskView {
  return {
    id: r.id,
    projectId: r.projectId,
    role: r.role,
    title: r.title,
    goal: r.goal,
    claims: r.claims,
    acceptance: r.acceptance,
    state: r.state,
    stateLabel: TASK_STATE_LABELS[r.state],
    branch: r.branch,
    iteration: r.iteration,
    submission: r.submission as Submission | null,
    prNumber: r.prNumber,
    prUrl: r.prUrl,
    error: r.error,
    approvalId: r.approvalId,
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime(),
  };
}

export function reportView(r: HarnessReportRow): ReportView {
  return {
    id: r.id,
    taskId: r.taskId,
    iteration: r.iteration,
    verdict: r.verdict,
    summary: r.summary,
    issues: r.issues,
    rechecks: r.rechecks,
    createdAt: r.createdAt.getTime(),
  };
}

export function approvalView(r: HarnessApprovalRow): ApprovalView {
  return {
    id: r.id,
    projectId: r.projectId,
    taskId: r.taskId,
    kind: r.kind,
    kindLabel: APPROVAL_KIND_LABELS[r.kind],
    title: r.title,
    reason: r.reason,
    proposal: r.proposal,
    state: r.state,
    comment: r.comment,
    createdAt: r.createdAt.getTime(),
    decidedAt: r.decidedAt?.getTime() ?? null,
  };
}

export function runView(r: HarnessRunRow): RunView {
  return {
    id: r.id,
    projectId: r.projectId,
    taskId: r.taskId,
    profile: r.profile,
    params: r.params,
    executor: r.executor,
    state: r.state as RunState,
    stateLabel: RUN_STATE_LABELS[r.state],
    runDir: r.runDir,
    exitCode: r.exitCode,
    error: r.error,
    done: r.done,
    total: r.total,
    startedAt: r.startedAt.getTime(),
    endedAt: r.endedAt?.getTime() ?? null,
  };
}
