import { and, asc, desc, eq, gt, inArray, type SQL, sql } from 'drizzle-orm';

import type { ClaudeRunResult } from '../claude/runner.ts';
import type { Db, Schema } from '../db/database.ts';
import { type Job, job, jobEvent, type JobEventKind, type JobEventRow, jobQueuePause, type JobStatus } from './schema.ts';

/** 재시작으로 끊긴 작업의 오류 글. */
export const INTERRUPTED_MESSAGE = '재시작으로 끊김';
/** 이벤트 한 줄 요약의 상한(dev 이벤트 버스와 같다). */
export const MAX_MESSAGE = 400;
/** 이벤트 본문의 상한(dev 와 같은 크기). 넘으면 앞과 끝을 남긴다 — 명령 출력은 끝이 중요하다. */
export const MAX_DETAIL = 20_000;
/** 줄 멈춤 행의 id(행은 하나뿐이다). */
const PAUSE_ROW = 1;
/** 이벤트를 한 번에 읽는 최대 수. */
const MAX_EVENTS = 2000;

export interface NewJob {
  readonly scope: string;
  readonly kind: string;
  readonly title: string;
  readonly input?: unknown;
}

export interface JobFilter {
  readonly scope?: string;
  readonly kinds?: readonly string[];
  readonly statuses?: readonly JobStatus[];
  /** 기본 100. */
  readonly limit?: number;
}

/**
 * 작업과 작업 이벤트의 저장(`jobs/schema.ts`). 제품의 DB(작업 테이블을 스키마에 넣은 것)를 받는다.
 * 상태를 바꾸는 메서드는 바뀌었는지를 돌려준다 — 이미 끝난 작업을 다시 닫지 않는다.
 */
export class JobStore {
  readonly #db: Db<Schema>;
  readonly #now: () => number;

  constructor(db: Db<Schema>, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  /** 줄에 넣는다(QUEUED). */
  insert(newJob: NewJob): Job {
    return this.#db
      .insert(job)
      .values({
        scope: newJob.scope,
        kind: newJob.kind,
        title: newJob.title,
        status: 'QUEUED',
        input: newJob.input ?? null,
        createdAt: this.#date(),
      })
      .returning()
      .get();
  }

  find(id: number): Job | null {
    return this.#db.select().from(job).where(eq(job.id, id)).get() ?? null;
  }

  /** 새것부터. */
  list(filter: JobFilter = {}): Job[] {
    if ((filter.kinds !== undefined && filter.kinds.length === 0) || (filter.statuses !== undefined && filter.statuses.length === 0)) {
      return [];
    }
    const conditions: SQL[] = [];
    if (filter.scope !== undefined) {
      conditions.push(eq(job.scope, filter.scope));
    }
    if (filter.kinds !== undefined) {
      conditions.push(inArray(job.kind, [...filter.kinds]));
    }
    if (filter.statuses !== undefined) {
      conditions.push(inArray(job.status, [...filter.statuses]));
    }
    return this.#db
      .select()
      .from(job)
      .where(and(...conditions))
      .orderBy(desc(job.id))
      .limit(Math.max(1, filter.limit ?? 100))
      .all();
  }

  /** 줄 선 것 중 가장 먼저 넣은 것. `holds` 가 참인 것은 건너뛴다. */
  nextQueued(holds?: (job: Job) => boolean): Job | null {
    const waiting = this.#db.select().from(job).where(eq(job.status, 'QUEUED')).orderBy(asc(job.id));
    return (holds === undefined ? waiting.limit(1).get() : waiting.all().find((j) => !holds(j))) ?? null;
  }

  /** 줄 선 작업 수. */
  queuedCount(): number {
    return (
      this.#db
        .select({ n: sql<number>`count(*)` })
        .from(job)
        .where(eq(job.status, 'QUEUED'))
        .get()?.n ?? 0
    );
  }

  /** QUEUED → RUNNING. */
  markRunning(id: number): boolean {
    const changed = this.#db
      .update(job)
      .set({ status: 'RUNNING', startedAt: this.#date() })
      .where(and(eq(job.id, id), eq(job.status, 'QUEUED')))
      .returning({ id: job.id })
      .all();
    return changed.length > 0;
  }

  /** 끝나지 않은(QUEUED·RUNNING) 작업을 닫는다. */
  finish(
    id: number,
    status: Exclude<JobStatus, 'QUEUED' | 'RUNNING'>,
    outcome: { readonly result?: unknown; readonly error?: string | null } = {},
  ): boolean {
    const changed = this.#db
      .update(job)
      .set({ status, result: outcome.result ?? null, error: outcome.error ?? null, finishedAt: this.#date() })
      .where(and(eq(job.id, id), inArray(job.status, ['QUEUED', 'RUNNING'])))
      .returning({ id: job.id })
      .all();
    return changed.length > 0;
  }

  /** 실행 결과를 적는다: 토큰·비용은 더하고(모르는 비용은 더하지 않는다), 세션은 마지막 것. */
  noteRun(id: number, run: Pick<ClaudeRunResult, 'sessionId' | 'usage'>): void {
    const u = run.usage;
    this.#db
      .update(job)
      .set({
        sessionId: run.sessionId,
        inputTokens: sql`${job.inputTokens} + ${u.input}`,
        outputTokens: sql`${job.outputTokens} + ${u.output}`,
        cacheReadTokens: sql`${job.cacheReadTokens} + ${u.cacheRead}`,
        cacheCreateTokens: sql`${job.cacheCreateTokens} + ${u.cacheCreate}`,
        ...(u.costUsd === null ? {} : { costUsd: sql`coalesce(${job.costUsd}, 0) + ${u.costUsd}` }),
      })
      .where(eq(job.id, id))
      .run();
  }

  /** 기동 때: RUNNING 으로 남은 작업(앞 프로세스가 돌리다 끊긴 것)을 FAILED 로 닫고 그 사실을 이벤트로 남긴다. 닫은 작업을 돌려준다. */
  failInterrupted(message: string = INTERRUPTED_MESSAGE): Job[] {
    const closed = this.#db
      .update(job)
      .set({ status: 'FAILED', error: message, finishedAt: this.#date() })
      .where(eq(job.status, 'RUNNING'))
      .returning()
      .all();
    for (const j of closed) {
      this.appendEvent(j.id, 'ERROR', message, null);
    }
    return closed;
  }

  /** `toolUseId` 는 실행기 활동의 `meta.toolUseId`(TOOL 과 TOOL_RESULT 를 짝짓는다). */
  appendEvent(jobId: number, kind: JobEventKind, message: string, detail: string | null, toolUseId: string | null = null): JobEventRow {
    return this.#db
      .insert(jobEvent)
      .values({
        jobId,
        kind,
        message: cutHead(message, MAX_MESSAGE),
        detail: detail === null ? null : cutMiddle(detail, MAX_DETAIL),
        toolUseId,
        at: this.#date(),
      })
      .returning()
      .get();
  }

  /** 작업의 이벤트를 차례대로(`afterId` 뒤부터, 이어 읽기). */
  events(jobId: number, options: { readonly afterId?: number; readonly limit?: number } = {}): JobEventRow[] {
    const limit = Math.min(Math.max(1, options.limit ?? MAX_EVENTS), MAX_EVENTS);
    return this.#db
      .select()
      .from(jobEvent)
      .where(and(eq(jobEvent.jobId, jobId), gt(jobEvent.id, options.afterId ?? 0)))
      .orderBy(asc(jobEvent.id))
      .limit(limit)
      .all();
  }

  /** 줄의 멈춤을 남긴다(하나만 둔다 — 있으면 바꾼다). */
  savePause(until: Date, reason: string): void {
    const at = this.#date();
    this.#db
      .insert(jobQueuePause)
      .values({ id: PAUSE_ROW, until, reason, at })
      .onConflictDoUpdate({ target: jobQueuePause.id, set: { until, reason, at } })
      .run();
  }

  /** 남겨 둔 멈춤. 없으면 null. 시각이 지났는지는 보지 않는다(부르는 쪽이 본다). */
  loadPause(): { readonly until: Date; readonly reason: string } | null {
    const row = this.#db.select().from(jobQueuePause).where(eq(jobQueuePause.id, PAUSE_ROW)).get();
    return row === undefined ? null : { until: row.until, reason: row.reason };
  }

  /** 남겨 둔 멈춤을 지운다. */
  clearPause(): void {
    this.#db.delete(jobQueuePause).where(eq(jobQueuePause.id, PAUSE_ROW)).run();
  }

  #date(): Date {
    return new Date(this.#now());
  }
}

function cutHead(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function cutMiddle(s: string, max: number): string {
  if (s.length <= max) {
    return s;
  }
  const half = Math.floor(max / 2);
  return `${s.slice(0, half)}\n…(중략)…\n${s.slice(-half)}`;
}
