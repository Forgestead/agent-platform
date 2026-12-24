import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';

/**
 * 이 PC 에서 재는 실험과 에이전트가 서로 비켜서게 한다. 측정이 자리를 잡으면 새 에이전트 차례는 측정이 끝날 때까지 시작하지 않고,
 * 측정은 이미 도는 차례가 끝나야 시작한다. 사람이 말을 건 대화는 기다리게 하지 않고 방해로 적는다.
 */
export class MeasureGate {
  #agents = 0;
  #holds = 0;
  #talks = 0;
  readonly #waiters = new Set<() => void>();

  get busy(): boolean {
    return this.#agents > 0;
  }

  /** 측정하는 동안 사람과 대화한 차례의 수(늘기만 한다). */
  get talks(): number {
    return this.#talks;
  }

  hold(): void {
    this.#holds++;
  }

  release(): void {
    this.#holds--;
    this.#wake();
  }

  /** 상태가 바뀔 때까지. */
  changed(): Promise<void> {
    return new Promise((resolve) => this.#waiters.add(resolve));
  }

  /** 에이전트 차례 하나를 돌린다. */
  async run<T>(ctx: Pick<JobContext, 'signal' | 'emit'>, talk: boolean, work: () => Promise<T>): Promise<T> {
    if (this.#holds > 0) {
      if (talk) {
        this.#talks++;
      } else {
        ctx.emit('INFO', '측정 실험이 끝나기를 기다립니다.');
        const aborted = Promise.withResolvers<void>();
        const abort = () => aborted.resolve();
        ctx.signal.addEventListener('abort', abort, { once: true });
        while (this.#holds > 0 && !ctx.signal.aborted) {
          await Promise.race([this.changed(), aborted.promise]);
        }
        ctx.signal.removeEventListener('abort', abort);
        ctx.signal.throwIfAborted();
      }
    }
    this.#agents++;
    try {
      return await work();
    } finally {
      this.#agents--;
      this.#wake();
    }
  }

  #wake(): void {
    const waiting = [...this.#waiters];
    this.#waiters.clear();
    for (const resolve of waiting) {
      resolve();
    }
  }
}
