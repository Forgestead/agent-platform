import { log } from '@forgestead/agent-core/log.ts';

import type { RecordChange } from '../api/types.ts';

export type RecordListener = (change: RecordChange) => void;

/**
 * 기록 변경 알림(프로젝트·자료·판·질문). 작업 줄의 알림(core `JobEvents`)과 함께 SSE(`/api/events`)로 화면에 보낸다.
 * 화면은 알림을 받으면 그 프로젝트의 기록을 다시 읽어 그린다(`web/src/lib/use-load.ts` 의 `aboutProject`).
 * 알림 자체로 카드에 표시를 내지는 않는다. 카드의 「바뀜」은 앞 판과의 비교(`src/stage/diff.ts`)에서 온다.
 */
export class RecordEvents {
  private readonly listeners = new Set<RecordListener>();

  subscribe(listener: RecordListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 던지는 구독자는 빼고 나머지에 계속 보낸다(core `JobEvents` 와 같은 규칙). */
  publish(change: RecordChange): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(change);
      } catch (e) {
        this.listeners.delete(listener);
        log.warn(`기록 알림 구독자를 뺐습니다: ${(e as Error).message}`);
      }
    }
  }

  get size(): number {
    return this.listeners.size;
  }
}
