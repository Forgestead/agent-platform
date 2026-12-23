import type { JobEvents } from '@forgestead/agent-core/jobs/events.ts';
import { JobEvents as LaneEvents } from '@forgestead/agent-core/jobs/events.ts';
import { JobQueue } from '@forgestead/agent-core/jobs/queue.ts';
import { type Job, job } from '@forgestead/agent-core/jobs/schema.ts';
import { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { and, asc, eq, ne, sql } from 'drizzle-orm';

import type { VideoDatabase } from '../db/open.ts';

/**
 * 작업 줄 둘. core 의 `JobQueue` 는 한 번에 하나만 돌아서, 채팅을 같은 줄에 넣으면 영상 만들기(몇 분)가 끝날 때까지 답이 오지
 * 않는다. 그래서 같은 표(`job`)를 종류로 나눠 채팅(`CHAT`)만 따로 도는 줄을 하나 더 둔다. core 를 고치지 않고 감싼 것이다.
 *
 * - 멈춤(사용량 한도)은 원래 줄이 기준이다. 채팅이 한도에 걸리면 원래 줄도 멈추고, 원래 줄이 다시 돌면 채팅 줄도 돈다.
 * - 멈춤 기록(`job_queue_pause`)과 끊긴 작업 정리(`failInterrupted`)는 원래 줄만 한다.
 */
export const CHAT_KIND = 'CHAT';

type Lane = 'main' | 'chat';

class LaneStore extends JobStore {
  constructor(
    private readonly db: VideoDatabase['db'],
    private readonly lane: Lane,
  ) {
    super(db);
  }

  private get waiting() {
    return and(eq(job.status, 'QUEUED'), this.lane === 'chat' ? eq(job.kind, CHAT_KIND) : ne(job.kind, CHAT_KIND));
  }

  override nextQueued(): Job | null {
    return this.db.select().from(job).where(this.waiting).orderBy(asc(job.id)).limit(1).get() ?? null;
  }

  override queuedCount(): number {
    return (
      this.db
        .select({ n: sql<number>`count(*)` })
        .from(job)
        .where(this.waiting)
        .get()?.n ?? 0
    );
  }

  override failInterrupted(message?: string): Job[] {
    return this.lane === 'main' ? super.failInterrupted(message) : [];
  }

  override savePause(until: Date, reason: string): void {
    if (this.lane === 'main') {
      super.savePause(until, reason);
    }
  }

  override clearPause(): void {
    if (this.lane === 'main') {
      super.clearPause();
    }
  }

  override loadPause(): { readonly until: Date; readonly reason: string } | null {
    return this.lane === 'main' ? super.loadPause() : null;
  }
}

export interface Lanes {
  /** 채팅이 아닌 모든 작업. */
  readonly queue: JobQueue;
  /** 채팅. 원래 줄을 먼저 `start` 한 뒤 시작한다. */
  readonly chatQueue: JobQueue;
  /** 종류를 보고 맞는 줄에서 중단한다(다른 줄에서 도는 작업을 끝난 것으로 닫지 않게). */
  abort(id: number): boolean;
}

/** `events` 는 화면이 구독하는 알림이다. 채팅 줄의 멈춤 알림은 내보내지 않는다(화면은 줄 하나의 상태만 안다). */
export function createLanes(db: VideoDatabase['db'], events: JobEvents): Lanes {
  const store = new JobStore(db);
  const queue = new JobQueue(new LaneStore(db, 'main'), events);
  const chatEvents = new LaneEvents();
  const chatQueue = new JobQueue(new LaneStore(db, 'chat'), chatEvents);
  chatEvents.subscribe((m) => {
    if (m.type !== 'queue') {
      events.publish(m);
    }
  });
  events.subscribe((m) => {
    if (m.type !== 'queue') {
      return;
    }
    if (m.status.pausedUntil === null) {
      chatQueue.resume();
    } else {
      chatQueue.pause(m.status.pausedUntil, m.status.pauseReason ?? '사용량 한도');
    }
  });
  return {
    queue,
    chatQueue,
    abort: (id) => (store.find(id)?.kind === CHAT_KIND ? chatQueue : queue).abort(id),
  };
}
