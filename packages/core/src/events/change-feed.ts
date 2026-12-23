import { log } from '../log.ts';

/**
 * 알림 하나를 여러 구독자에게 보낸다. 작업 줄의 `JobEvents` 와 제품의 기록 변경 알림(research, video 의 `RecordEvents`)이
 * 같은 규칙으로 쓰던 것을 옮겼다.
 *
 * - 구독자가 던지면 그 구독자만 빼고 나머지에 계속 보낸다(다른 화면 연결과 알린 쪽을 멈추지 않는다).
 * - 보내는 중에 구독하거나 그만둬도 된다(그때의 목록 사본으로 돈다).
 */
export class ChangeFeed<T> {
  readonly #label: string;
  readonly #listeners = new Set<(change: T) => void>();

  /** `label` 은 구독자를 뺄 때 로그에 적는 이름(예: `기록 알림`). */
  constructor(label: string) {
    this.#label = label;
  }

  /** 구독한다. 돌려준 함수를 부르면 그만 받는다. */
  subscribe(listener: (change: T) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  publish(change: T): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener(change);
      } catch (e) {
        this.#listeners.delete(listener);
        log.warn(`${this.#label} 구독자를 뺐습니다(받다가 실패): ${(e as Error).message}`);
      }
    }
  }

  /** 지금 구독자 수. */
  get size(): number {
    return this.#listeners.size;
  }
}
