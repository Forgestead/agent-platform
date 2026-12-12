import { log } from '../log.ts';
import type { Job, JobEventRow } from './schema.ts';

/** 줄의 상태(`JobQueue.status()`). */
export interface QueueStatus {
  /** 지금 도는 작업 id. */
  readonly running: number | null;
  /** 줄 선 작업 수. */
  readonly queued: number;
  /** 사용량 한도로 멈췄으면 풀리는 시각. */
  readonly pausedUntil: Date | null;
  /** 멈춘 까닭(한도 글). */
  readonly pauseReason: string | null;
}

/**
 * 구독자가 받는 것.
 * - `job`: 작업의 상태·토큰이 바뀌었다(접수·시작·끝·중단, 실행 결과 기록).
 * - `activity`: 작업에 이벤트가 붙었다(실행기 활동·안내).
 * - `queue`: 줄이 멈추거나 다시 돈다.
 */
export type JobEventMessage =
  | { readonly type: 'job'; readonly job: Job }
  | { readonly type: 'activity'; readonly event: JobEventRow }
  | { readonly type: 'queue'; readonly status: QueueStatus };

export type JobEventListener = (message: JobEventMessage) => void;

/**
 * 작업 상태 변화와 활동 이벤트의 구독. 제품의 SSE 라우트가 `http/sse.ts` 와 함께 쓴다:
 * `sseResponse((channel) => events.subscribe((m) => channel.send(m.type, JSON.stringify(m))))`.
 * 구독자가 던지면 그 구독자만 뺀다(다른 구독자와 작업 줄을 멈추지 않는다).
 */
export class JobEvents {
  readonly #listeners = new Set<JobEventListener>();

  /** 구독한다. 돌려준 함수를 부르면 그만 받는다. */
  subscribe(listener: JobEventListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  publish(message: JobEventMessage): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener(message);
      } catch (e) {
        this.#listeners.delete(listener);
        log.warn(`작업 이벤트 구독자를 뺐습니다(받다가 실패): ${(e as Error).message}`);
      }
    }
  }

  /** 지금 구독자 수. */
  get size(): number {
    return this.#listeners.size;
  }
}
