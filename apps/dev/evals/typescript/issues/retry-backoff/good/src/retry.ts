export interface RetryOptions {
  /** 처음 부르는 것까지 센 횟수. */
  readonly times: number;
  /** 첫 실패 뒤 기다리는 시간. 실패할 때마다 두 배로 늘린다. */
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  /** 취소되면 바로 `signal.reason` 을 던진다. */
  readonly signal?: AbortSignal;
}

/** `run` 이 실패하면 `times` 번까지 다시 부른다. 끝내 실패하면 마지막 오류를 던진다. */
export async function retry<T>(run: () => Promise<T>, options: RetryOptions): Promise<T> {
  const { times, baseDelayMs = 0, maxDelayMs = Infinity, signal } = options;
  let last: unknown;
  for (let i = 0; i < times; i++) {
    if (i > 0 && baseDelayMs > 0) {
      await wait(Math.min(baseDelayMs * 2 ** (i - 1), maxDelayMs), signal);
    }
    signal?.throwIfAborted();
    try {
      return await run();
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}
