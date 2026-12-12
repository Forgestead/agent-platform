import { ClaudeRunError, type ClaudeRunResult } from '../claude/runner.ts';
import { AgentError, UsageLimitError } from '../claude/types.ts';
import { log } from '../log.ts';
import type { JobEvents, QueueStatus } from './events.ts';
import type { Job, JobEventKind } from './schema.ts';
import type { JobStore } from './store.ts';

/** 처리기가 받는 것. `emit` 은 실행기의 `onActivity` 로 그대로 넘길 수 있다. */
export interface JobContext {
  /** 이 작업의 중단(`JobQueue.abort`·`close`). 실행기의 `signal` 로 넘긴다. */
  readonly signal: AbortSignal;
  /** 작업 이벤트를 남기고 구독자에게 알린다. */
  readonly emit: (kind: JobEventKind, message: string, detail?: string | null) => void;
  /** 실행 결과(세션·토큰·비용)를 작업에 더한다. 실행할 때마다 부른다. */
  readonly noteRun: (run: Pick<ClaudeRunResult, 'sessionId' | 'usage'>) => void;
}

/** 작업 하나를 처리한다. 돌려준 값이 작업의 `result`(JSON)가 된다. */
export type JobHandler = (job: Job, ctx: JobContext) => Promise<unknown>;

export interface JobQueueOptions {
  readonly now?: () => number;
}

/** 중단된 작업의 오류 글. */
export const ABORTED_MESSAGE = '중단됨';

/** setTimeout 이 받는 가장 긴 시간(약 24.8일). 더 길면 나눠 기다린다. */
const MAX_TIMER_MS = 2_147_483_647;

interface Running {
  readonly id: number;
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

/**
 * 한 번에 하나씩 도는 Claude 작업 줄(연구·영상 공용). 작업은 `JobStore` 에 남고, 바뀔 때마다 `JobEvents` 로 알린다.
 *
 * - 동시 1: 넣은 차례대로 하나씩 돈다. `start()` 전에는 받아 두기만 한다.
 * - 중단: 줄 선 작업은 바로 ABORTED, 도는 작업은 `signal` 로 알리고 처리기가 끝나면 ABORTED.
 * - 사용량 한도(`UsageLimitError`): 그 작업을 FAILED(한도 글·리셋 시각)로 닫고, 리셋 시각까지 줄을 멈춘 뒤 다시 돈다.
 * - 기동 정리: `start()` 가 앞 프로세스에서 RUNNING 으로 남은 작업을 FAILED(「재시작으로 끊김」)로 닫는다.
 */
export class JobQueue {
  readonly #store: JobStore;
  readonly #events: JobEvents;
  readonly #now: () => number;
  readonly #handlers = new Map<string, JobHandler>();
  #started = false;
  #closed = false;
  #running: Running | null = null;
  #pause: { until: Date; reason: string } | null = null;
  #pauseTimer: ReturnType<typeof setTimeout> | null = null;
  #idleWaiters: (() => void)[] = [];

  constructor(store: JobStore, events: JobEvents, options: JobQueueOptions = {}) {
    this.#store = store;
    this.#events = events;
    this.#now = options.now ?? Date.now;
  }

  /** 종류마다 처리기를 하나 둔다(다시 부르면 바꾼다). */
  handle(kind: string, handler: JobHandler): void {
    this.#handlers.set(kind, handler);
  }

  /** 기동: 끊긴 작업을 닫고 줄을 돌리기 시작한다. 닫은 작업을 돌려준다. */
  start(): Job[] {
    if (this.#started || this.#closed) {
      return [];
    }
    this.#started = true;
    const closed = this.#store.failInterrupted();
    for (const job of closed) {
      this.#publishJob(job.id);
    }
    this.#kick();
    return closed;
  }

  /** 줄에 넣는다. */
  submit(kind: string, scope: string, title: string, input: unknown): Job {
    if (this.#closed) {
      throw new Error('작업 줄을 닫았습니다.');
    }
    const job = this.#store.insert({ kind, scope, title, input });
    this.#events.publish({ type: 'job', job });
    this.#kick();
    return job;
  }

  /** 작업을 중단한다. 줄 선 것은 바로 ABORTED, 도는 것은 `signal` 로 알린다. 끝났거나 없는 작업이면 false. */
  abort(id: number): boolean {
    if (this.#running?.id === id) {
      this.#running.controller.abort();
      return true;
    }
    if (this.#store.finish(id, 'ABORTED', { error: ABORTED_MESSAGE })) {
      this.#publishJob(id);
      this.#settle();
      return true;
    }
    return false;
  }

  status(): QueueStatus {
    return {
      running: this.#running?.id ?? null,
      queued: this.#store.queuedCount(),
      pausedUntil: this.#pause?.until ?? null,
      pauseReason: this.#pause?.reason ?? null,
    };
  }

  /** `until` 까지 줄을 멈춘다(도는 작업은 그대로 둔다). 기동 때 알고 있던 한도를 다시 걸 때도 쓴다. */
  pause(until: Date, reason: string): void {
    this.#clearPauseTimer();
    this.#pause = { until, reason };
    this.#events.publish({ type: 'queue', status: this.status() });
    this.#armPauseTimer();
    this.#settle();
  }

  /** 멈춘 줄을 바로 다시 돌린다. */
  resume(): void {
    if (this.#pause === null) {
      return;
    }
    this.#clearPauseTimer();
    this.#pause = null;
    this.#events.publish({ type: 'queue', status: this.status() });
    this.#kick();
  }

  /** 도는 작업이 없고 더 돌릴 것이 없을 때(줄이 비었거나 멈췄거나 시작 전·닫힘) 풀린다. */
  idle(): Promise<void> {
    if (this.#isIdle()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.#idleWaiters.push(resolve));
  }

  /** 닫는다: 더 받지도 돌리지도 않고, 도는 작업은 중단해 끝나기를 기다린다. 줄 선 작업은 그대로 둔다(다음 기동에 돈다). */
  async close(): Promise<void> {
    this.#closed = true;
    this.#clearPauseTimer();
    const running = this.#running;
    if (running !== null) {
      running.controller.abort();
      await running.done;
    }
    this.#settle();
  }

  #kick(): void {
    if (!this.#started || this.#closed || this.#running !== null || this.#pause !== null) {
      this.#settle();
      return;
    }
    let next: Job | null;
    try {
      next = this.#store.nextQueued();
      if (next !== null && !this.#store.markRunning(next.id)) {
        next = null;
      }
    } catch (e) {
      log.error(`작업 줄: 다음 작업을 꺼내지 못했습니다: ${(e as Error).message}`);
      next = null;
    }
    if (next === null) {
      this.#settle();
      return;
    }
    const controller = new AbortController();
    const done = Promise.withResolvers<void>();
    this.#running = { id: next.id, controller, done: done.promise };
    const job = next;
    void this.#run(job, controller).finally(() => {
      this.#running = null;
      done.resolve();
      this.#kick();
    });
  }

  async #run(queued: Job, controller: AbortController): Promise<void> {
    const id = queued.id;
    const job = this.#store.find(id) ?? queued;
    this.#events.publish({ type: 'job', job });
    const ctx: JobContext = {
      signal: controller.signal,
      emit: (kind, message, detail = null) => this.#emit(id, kind, message, detail),
      noteRun: (run) => {
        this.#store.noteRun(id, run);
        this.#publishJob(id);
      },
    };
    ctx.emit('INFO', '▶ 시작');
    try {
      const handler = this.#handlers.get(job.kind);
      if (handler === undefined) {
        throw new Error(`처리기가 없는 작업 종류입니다: ${job.kind}`);
      }
      const result = await handler(job, ctx);
      if (controller.signal.aborted) {
        this.#close(id, 'ABORTED', { result, error: ABORTED_MESSAGE }, ['INFO', '■ 중단됨']);
      } else {
        this.#close(id, 'DONE', { result }, ['INFO', '■ 완료']);
      }
    } catch (e) {
      this.#fail(id, e, controller.signal.aborted);
    }
  }

  #fail(id: number, e: unknown, abortRequested: boolean): void {
    if (e instanceof ClaudeRunError) {
      // 오류로 끝났거나 중단된 실행도 그때까지 쓴 토큰은 남긴다
      this.#store.noteRun(id, e.run);
    }
    const message = e instanceof Error ? e.message : String(e);
    if (abortRequested || (e instanceof AgentError && e.aborted)) {
      this.#close(id, 'ABORTED', { error: ABORTED_MESSAGE }, ['INFO', '■ 중단됨']);
      return;
    }
    if (e instanceof UsageLimitError) {
      this.#close(id, 'FAILED', { error: message }, ['ERROR', `✖ 사용량 한도: ${message}`]);
      this.#emit(id, 'INFO', `줄을 멈춥니다(리셋 ${e.until.toISOString()} 까지)`, null);
      this.pause(e.until, message);
      return;
    }
    this.#close(id, 'FAILED', { error: message }, ['ERROR', `✖ 실패: ${message}`]);
  }

  #close(id: number, status: 'DONE' | 'FAILED' | 'ABORTED', outcome: { result?: unknown; error?: string }, event: [JobEventKind, string]): void {
    try {
      this.#store.finish(id, status, outcome);
    } catch (e) {
      // 결과를 JSON 으로 담지 못하는 등 — 작업이 RUNNING 으로 남지 않게 오류로라도 닫는다
      log.error(`작업 ${id} 을 닫지 못했습니다: ${(e as Error).message}`);
      this.#store.finish(id, 'FAILED', { error: `결과를 저장하지 못했습니다: ${(e as Error).message}` });
    }
    this.#emit(id, event[0], event[1], null);
    this.#publishJob(id);
  }

  #emit(id: number, kind: JobEventKind, message: string, detail: string | null): void {
    try {
      const event = this.#store.appendEvent(id, kind, message, detail);
      this.#events.publish({ type: 'activity', event });
    } catch (e) {
      // 이벤트를 남기지 못해도 작업은 계속한다
      log.warn(`작업 ${id} 이벤트를 남기지 못했습니다: ${(e as Error).message}`);
    }
  }

  #publishJob(id: number): void {
    const job = this.#store.find(id);
    if (job !== null) {
      this.#events.publish({ type: 'job', job });
    }
  }

  #armPauseTimer(): void {
    const pause = this.#pause;
    if (pause === null || this.#closed) {
      return;
    }
    const left = pause.until.getTime() - this.#now();
    // 기다림을 푸는 타이머라 unref 하지 않는다
    this.#pauseTimer = setTimeout(
      () => {
        this.#pauseTimer = null;
        if (this.#pause !== pause) {
          return;
        }
        if (pause.until.getTime() > this.#now()) {
          this.#armPauseTimer(); // 너무 길어 나눠 기다리는 중
          return;
        }
        this.resume();
      },
      Math.min(Math.max(0, left), MAX_TIMER_MS),
    );
  }

  #clearPauseTimer(): void {
    if (this.#pauseTimer !== null) {
      clearTimeout(this.#pauseTimer);
      this.#pauseTimer = null;
    }
  }

  #isIdle(): boolean {
    if (this.#running !== null) {
      return false;
    }
    return !this.#started || this.#closed || this.#pause !== null || this.#store.queuedCount() === 0;
  }

  #settle(): void {
    if (this.#idleWaiters.length > 0 && this.#isIdle()) {
      for (const resolve of this.#idleWaiters.splice(0)) {
        resolve();
      }
    }
  }
}
