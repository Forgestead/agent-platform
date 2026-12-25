import { ClaudeRunError } from '../claude/runner.ts';
import { type ActivityMeta, AgentError, type ClaudeRunResult, UsageLimitError } from '../claude/types.ts';
import { log } from '../log.ts';
import type { JobEvents, QueueStatus } from './events.ts';
import type { Job, JobEventKind } from './schema.ts';
import type { JobStore } from './store.ts';

/** 처리기가 받는 것. `emit` 은 실행기의 `onActivity` 로 그대로 넘길 수 있다. */
export interface JobContext {
  /** 이 작업의 중단(`JobQueue.abort`·`close`). 실행기의 `signal` 로 넘긴다. */
  readonly signal: AbortSignal;
  /** 작업 이벤트를 남기고 구독자에게 알린다. `meta.toolUseId` 는 `job_event.tool_use_id` 에 남는다. */
  readonly emit: (kind: JobEventKind, message: string, detail?: string | null, meta?: ActivityMeta) => void;
  /**
   * 성공한 실행의 결과(세션·토큰·비용)를 작업에 더한다. 실행할 때마다 부른다.
   * 처리기가 던진 `ClaudeRunError`·`UsageLimitError` 의 `run` 은 큐가 기록한다. 같은 `run` 객체는 한 번만 더한다.
   */
  readonly noteRun: (run: Pick<ClaudeRunResult, 'sessionId' | 'usage'>) => void;
}

/** 작업 하나를 처리한다. 돌려준 값이 작업의 `result`(JSON)가 된다. */
export type JobHandler = (job: Job, ctx: JobContext) => Promise<unknown>;

export interface JobQueueOptions {
  readonly now?: () => number;
  /**
   * 지금은 시작하지 않을 작업(자동으로 이어진 작업을 통합 화면의 배분이 막았을 때). 줄에 그대로 두고 뒤의 작업을 먼저 돌린다.
   * 답이 바뀌면 `wake` 를 부른다.
   */
  readonly holds?: (job: Job) => boolean;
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
 * - 멈춤 유지: 멈춤은 저장소(`job_queue_pause`)에 남고, `start()` 가 리셋 전이면 되살린다.
 */
export class JobQueue {
  readonly #store: JobStore;
  readonly #events: JobEvents;
  readonly #now: () => number;
  readonly #holds: ((job: Job) => boolean) | undefined;
  readonly #handlers = new Map<string, JobHandler>();
  #started = false;
  #closed = false;
  #running: Running | null = null;
  #pause: { until: Date; reason: string } | null = null;
  #pauseTimer: ReturnType<typeof setTimeout> | null = null;
  #idleWaiters: (() => void)[] = [];
  /** 이미 더한 실행 결과(같은 객체를 두 번 더하지 않는다 — 처리기가 기록하고 다시 던진 오류의 `run`). */
  readonly #noted = new WeakSet<object>();

  constructor(store: JobStore, events: JobEvents, options: JobQueueOptions = {}) {
    this.#store = store;
    this.#events = events;
    this.#now = options.now ?? Date.now;
    this.#holds = options.holds;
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
    this.#restorePause();
    this.#kick();
    return closed;
  }

  /** 줄에 넣는다. */
  submit(kind: string, scope: string, title: string, input: unknown): Job {
    if (this.#closed) {
      throw new Error('작업 큐를 닫았습니다.');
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

  /**
   * `until` 까지 줄을 멈춘다(도는 작업은 그대로 둔다). 멈춤은 저장소에 남아, 다시 띄운 프로세스의 `start()` 가
   * 리셋 시각이 지나지 않았으면 되살린다.
   */
  pause(until: Date, reason: string): void {
    this.#clearPauseTimer();
    this.#pause = { until, reason };
    this.#savePause(this.#pause);
    this.#publishQueue();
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
    this.#savePause(null);
    this.#publishQueue();
    this.#kick();
  }

  /** 막아 두었던 작업(`holds`)을 다시 본다. */
  wake(): void {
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
      next = this.#store.nextQueued(this.#holds);
      if (next !== null && !this.#store.markRunning(next.id)) {
        next = null;
      }
    } catch (e) {
      log.error(`작업 큐: 다음 작업을 꺼내지 못했습니다: ${(e as Error).message}`);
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
    void this.#run(job, controller)
      .catch((e) => {
        // #run 은 던지지 않게 짰다. 그래도 새면 로그만 남긴다(처리되지 않은 거부를 만들지 않는다)
        log.error(`작업 ${job.id}을 돌리다 처리하지 못한 오류: ${messageOf(e)}`);
      })
      .finally(() => {
        this.#running = null;
        done.resolve();
        try {
          this.#kick();
        } catch (e) {
          // #kick 도 던지지 않게 짰다. 그래도 새면 로그만 남긴다(.finally 의 예외는 처리되지 않은 거부가 된다)
          log.error(`작업 큐: 다음 작업으로 넘어가지 못했습니다: ${messageOf(e)}`);
        }
      });
  }

  async #run(queued: Job, controller: AbortController): Promise<void> {
    const id = queued.id;
    const job = this.#find(id) ?? { ...queued, status: 'RUNNING' as const };
    this.#events.publish({ type: 'job', job });
    const ctx: JobContext = {
      signal: controller.signal,
      emit: (kind, message, detail = null, meta) => this.#emit(id, kind, message, detail, meta?.toolUseId ?? null),
      noteRun: (run) => {
        if (this.#noted.has(run)) {
          return;
        }
        this.#store.noteRun(id, run);
        this.#noted.add(run);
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
    const run = e instanceof ClaudeRunError || e instanceof UsageLimitError ? e.run : null;
    if (run !== null && !this.#noted.has(run)) {
      // 오류로 끝났거나 중단되거나 한도에 걸린 실행도 그때까지 쓴 토큰은 남긴다. 기록이 실패해도 작업은 닫는다
      try {
        this.#store.noteRun(id, run);
        this.#noted.add(run);
      } catch (noteError) {
        log.error(`작업 ${id}의 실행 토큰을 남기지 못했습니다: ${messageOf(noteError)}`);
      }
    }
    const message = e instanceof Error ? e.message : String(e);
    if (abortRequested || (e instanceof AgentError && e.aborted)) {
      this.#close(id, 'ABORTED', { error: ABORTED_MESSAGE }, ['INFO', '■ 중단됨']);
      return;
    }
    if (e instanceof UsageLimitError) {
      this.#close(id, 'FAILED', { error: message }, ['ERROR', `✖ 사용량 한도: ${message}`]);
      this.#emit(id, 'INFO', `작업 큐를 멈춥니다(초기화 ${e.until.toISOString()}까지)`, null, null);
      this.pause(e.until, message);
      return;
    }
    this.#close(id, 'FAILED', { error: message }, ['ERROR', `✖ 실패: ${message}`]);
  }

  #close(
    id: number,
    status: 'DONE' | 'FAILED' | 'ABORTED',
    outcome: { result?: unknown; error?: string },
    event: [JobEventKind, string],
  ): void {
    try {
      this.#store.finish(id, status, outcome);
    } catch (e) {
      // 결과를 JSON 으로 담지 못하는 등 — 작업이 RUNNING 으로 남지 않게 오류로라도 닫는다
      log.error(`작업 ${id}을 닫지 못했습니다: ${messageOf(e)}`);
      try {
        this.#store.finish(id, 'FAILED', { error: `결과를 저장하지 못했습니다: ${messageOf(e)}` });
      } catch (again) {
        // DB 가 잠긴 등 — 이 작업은 RUNNING 으로 남고 다음 기동이 「재시작으로 끊김」으로 닫는다
        log.error(`작업 ${id}을 오류로도 닫지 못했습니다: ${messageOf(again)}`);
      }
    }
    this.#emit(id, event[0], event[1], null, null);
    this.#publishJob(id);
  }

  #emit(id: number, kind: JobEventKind, message: string, detail: string | null, toolUseId: string | null): void {
    try {
      const event = this.#store.appendEvent(id, kind, message, detail, toolUseId);
      this.#events.publish({ type: 'activity', event });
    } catch (e) {
      // 이벤트를 남기지 못해도 작업은 계속한다
      log.warn(`작업 ${id} 이벤트를 남기지 못했습니다: ${messageOf(e)}`);
    }
  }

  /** 작업을 읽는다. 읽지 못하면 로그를 남기고 null(돌리던 일은 계속한다). */
  #find(id: number): Job | null {
    try {
      return this.#store.find(id);
    } catch (e) {
      log.warn(`작업 ${id}을 불러오지 못했습니다: ${messageOf(e)}`);
      return null;
    }
  }

  /** 줄 상태를 알린다. 줄 선 수를 읽지 못해도 멈춤·재개는 그대로 건다. */
  #publishQueue(): void {
    try {
      this.#events.publish({ type: 'queue', status: this.status() });
    } catch (e) {
      log.warn(`작업 큐 상태를 알리지 못했습니다: ${messageOf(e)}`);
    }
  }

  #publishJob(id: number): void {
    const job = this.#find(id);
    if (job !== null) {
      this.#events.publish({ type: 'job', job });
    }
  }

  /**
   * 기동 때 앞 프로세스가 남긴 멈춤을 되살린다. 리셋 시각이 지났으면 지운다.
   * `start()` 전에 `pause` 로 건 멈춤이 있으면 그것을 둔다(이미 저장소에 남겼다). 읽지 못하면 로그만 남기고 멈추지 않는다.
   */
  #restorePause(): void {
    if (this.#pause !== null) {
      return;
    }
    let saved: { readonly until: Date; readonly reason: string } | null;
    try {
      saved = this.#store.loadPause();
    } catch (e) {
      log.warn(`작업 큐: 남겨 둔 멈춤을 불러오지 못했습니다: ${messageOf(e)}`);
      return;
    }
    if (saved === null) {
      return;
    }
    if (saved.until.getTime() <= this.#now()) {
      this.#savePause(null);
      return;
    }
    log.info(`작업 큐: 앞 실행의 멈춤을 이어 갑니다(초기화 ${saved.until.toISOString()}까지)`);
    this.#pause = { until: saved.until, reason: saved.reason };
    this.#publishQueue();
    this.#armPauseTimer();
  }

  /** 멈춤을 저장소에 남기거나(null 이면) 지운다. 실패해도 메모리의 멈춤은 그대로 건다. */
  #savePause(pause: { readonly until: Date; readonly reason: string } | null): void {
    try {
      if (pause === null) {
        this.#store.clearPause();
      } else {
        this.#store.savePause(pause.until, pause.reason);
      }
    } catch (e) {
      log.warn(`작업 큐: 멈춤을 ${pause === null ? '삭제하지' : '남기지'} 못했습니다: ${messageOf(e)}`);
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
    if (!this.#started || this.#closed || this.#pause !== null) {
      return true;
    }
    try {
      return this.#store.nextQueued(this.#holds) === null;
    } catch (e) {
      // 줄 선 수를 읽지 못하면(DB 잠김 등) 더 돌릴 수 없으니 쉬는 것으로 본다 — 기다리는 쪽(종료 등)을 묶어 두지 않는다.
      // 줄 선 작업은 그대로 남아 다음에 줄을 돌릴 때(submit·resume·다음 기동) 돈다
      log.warn(`작업 큐: 대기 중인 작업 수를 읽지 못해 쉬는 것으로 봅니다: ${messageOf(e)}`);
      return true;
    }
  }

  #settle(): void {
    if (this.#idleWaiters.length > 0 && this.#isIdle()) {
      for (const resolve of this.#idleWaiters.splice(0)) {
        resolve();
      }
    }
  }
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
