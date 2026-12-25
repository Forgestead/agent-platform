import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';

import type { Db, Schema } from '../db/database.ts';
import { JobEvents, type QueueStatus } from './events.ts';
import { type JobHandler, JobQueue, type JobQueueOptions } from './queue.ts';
import { type Job, job } from './schema.ts';
import { JobStore } from './store.ts';

/** 줄 하나가 맡는 종류: 곁줄은 적은 종류만, 원래 줄은 곁줄에 적힌 종류를 뺀 나머지. */
interface LaneKinds {
  readonly main: boolean;
  readonly kinds: readonly string[];
}

/** 같은 작업 표에서 자기 종류만 꺼내는 저장소. 끊긴 작업 정리와 멈춤 기록은 원래 줄만 한다. */
class LaneStore extends JobStore {
  readonly #db: Db<Schema>;
  readonly #lane: LaneKinds;

  constructor(db: Db<Schema>, lane: LaneKinds, now?: () => number) {
    super(db, now);
    this.#db = db;
    this.#lane = lane;
  }

  get #waiting() {
    const kinds = [...this.#lane.kinds];
    return and(eq(job.status, 'QUEUED'), this.#lane.main ? notInArray(job.kind, kinds) : inArray(job.kind, kinds));
  }

  override nextQueued(holds?: (job: Job) => boolean): Job | null {
    const waiting = this.#db.select().from(job).where(this.#waiting).orderBy(asc(job.id));
    return (holds === undefined ? waiting.limit(1).get() : waiting.all().find((j) => !holds(j))) ?? null;
  }

  override queuedCount(): number {
    return (
      this.#db
        .select({ n: sql<number>`count(*)` })
        .from(job)
        .where(this.#waiting)
        .get()?.n ?? 0
    );
  }

  override failInterrupted(message?: string): Job[] {
    return this.#lane.main ? super.failInterrupted(message) : [];
  }

  override savePause(until: Date, reason: string): void {
    if (this.#lane.main) {
      super.savePause(until, reason);
    }
  }

  override clearPause(): void {
    if (this.#lane.main) {
      super.clearPause();
    }
  }

  override loadPause(): { readonly until: Date; readonly reason: string } | null {
    return this.#lane.main ? super.loadPause() : null;
  }
}

/**
 * 나란히 도는 작업 줄 여럿(같은 작업 표). `JobQueue` 는 한 번에 하나만 돌아서, 대화를 긴 작업과 같은 줄에 넣으면 그 작업이 끝날
 * 때까지 답이 오지 않는다. 적은 종류는 곁줄에서, 나머지는 원래 줄에서 돈다. 줄 안에서는 전처럼 넣은 차례대로 하나씩이다.
 *
 * - 쓰는 쪽은 줄 하나(`JobQueue`)처럼 다룬다. 접수와 중단은 종류를 보고 맞는 줄로 간다.
 * - 멈춤(사용량 한도)은 함께한다: 어느 줄이 걸려도 모두 멈추고, 함께 다시 돈다.
 * - 구독자는 줄 여럿을 합친 상태 하나를 받는다.
 */
export class JobLanes {
  readonly #store: JobStore;
  readonly #events: JobEvents;
  readonly #main: JobQueue;
  readonly #sides: readonly { readonly kinds: readonly string[]; readonly queue: JobQueue }[];
  #syncing = false;

  /** `sides`: 곁줄마다 맡을 종류. 예: `[['CHAT'], ['MANAGER']]`. 한 종류는 한 줄에만 적는다. */
  constructor(db: Db<Schema>, events: JobEvents, sides: readonly (readonly string[])[], options: JobQueueOptions = {}) {
    const all = sides.flat();
    if (new Set(all).size !== all.length) {
      throw new Error(`한 작업 종류를 두 줄에 적었습니다: ${all.join(', ')}`);
    }
    this.#store = new JobStore(db, options.now);
    this.#events = events;
    const lane = (kinds: LaneKinds): JobQueue => {
      const own = new JobEvents();
      const queue = new JobQueue(new LaneStore(db, kinds, options.now), own, options);
      own.subscribe((m) => {
        if (m.type === 'queue') {
          this.#follow(queue, m.status);
        } else {
          events.publish(m);
        }
      });
      return queue;
    };
    this.#main = lane({ main: true, kinds: all });
    this.#sides = sides.map((kinds) => ({ kinds, queue: lane({ main: false, kinds }) }));
  }

  get #queues(): readonly JobQueue[] {
    return [this.#main, ...this.#sides.map((s) => s.queue)];
  }

  #of(kind: string): JobQueue {
    return this.#sides.find((s) => s.kinds.includes(kind))?.queue ?? this.#main;
  }

  /** 줄 하나가 멈추거나 다시 돌면 나머지도 따르게 하고, 합친 상태를 한 번 알린다. */
  #follow(from: JobQueue, status: QueueStatus): void {
    if (this.#syncing) {
      return;
    }
    this.#syncing = true;
    try {
      for (const queue of this.#queues.filter((q) => q !== from)) {
        if (status.pausedUntil === null) {
          queue.resume();
        } else {
          queue.pause(status.pausedUntil, status.pauseReason ?? '사용량 한도');
        }
      }
    } finally {
      this.#syncing = false;
    }
    this.#events.publish({ type: 'queue', status: this.status() });
  }

  /** 종류마다 처리기를 하나 둔다(다시 부르면 바꾼다). */
  handle(kind: string, handler: JobHandler): void {
    this.#of(kind).handle(kind, handler);
  }

  /**
   * 기동: 끊긴 작업을 모두 닫고 원래 줄, 곁줄 차례로 돌린다. 닫은 작업을 돌려준다. `beforeSides` 는 곁줄을 돌리기 전에
   * 한 번 부른다(끊긴 작업에 맞춰 기록을 정리할 자리).
   */
  start(beforeSides?: (closed: readonly Job[]) => void): Job[] {
    const closed = this.#main.start();
    beforeSides?.(closed);
    // 원래 줄이 되살린 멈춤을 곁줄도 따른다(되살릴 때는 알림이 없다)
    const { pausedUntil, pauseReason } = this.#main.status();
    this.#syncing = true;
    try {
      for (const { queue } of this.#sides) {
        if (pausedUntil !== null) {
          queue.pause(pausedUntil, pauseReason ?? '사용량 한도');
        }
      }
    } finally {
      this.#syncing = false;
    }
    for (const { queue } of this.#sides) {
      queue.start();
    }
    return closed;
  }

  submit(kind: string, scope: string, title: string, input: unknown): Job {
    return this.#of(kind).submit(kind, scope, title, input);
  }

  abort(id: number): boolean {
    const found = this.#store.find(id);
    return found !== null && this.#of(found.kind).abort(id);
  }

  /** 합친 상태. `running` 은 원래 줄의 작업이 먼저다. 도는 작업이 여럿일 수 있어 수는 {@link runningCount} 로 센다. */
  status(): QueueStatus {
    const each = this.#queues.map((q) => q.status());
    const paused = each.find((s) => s.pausedUntil !== null);
    return {
      running: each.find((s) => s.running !== null)?.running ?? null,
      queued: each.reduce((n, s) => n + s.queued, 0),
      pausedUntil: paused?.pausedUntil ?? null,
      pauseReason: paused?.pauseReason ?? null,
    };
  }

  /** 지금 도는 작업 수. */
  runningCount(): number {
    return this.#queues.filter((q) => q.status().running !== null).length;
  }

  pause(until: Date, reason: string): void {
    this.#main.pause(until, reason);
  }

  resume(): void {
    this.#main.resume();
  }

  /** 막아 두었던 작업(`holds`)을 다시 본다. */
  wake(): void {
    for (const queue of this.#queues) {
      queue.wake();
    }
  }

  /** 모든 줄이 쉴 때 풀린다. 한 줄의 작업이 다른 줄에 일을 넣을 수 있어 도는 것이 없을 때까지 다시 본다. `kind` 를 주면 그 종류의 줄만. */
  async idle(kind?: string): Promise<void> {
    if (kind !== undefined) {
      return this.#of(kind).idle();
    }
    do {
      await Promise.all(this.#queues.map((q) => q.idle()));
    } while (this.runningCount() > 0);
  }

  async close(): Promise<void> {
    await Promise.all(this.#queues.map((q) => q.close()));
  }
}
