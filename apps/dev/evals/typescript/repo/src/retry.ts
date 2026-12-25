export interface RetryOptions {
  /** 처음 부르는 것까지 센 횟수. */
  readonly times: number;
}

/** `run` 이 실패하면 `times` 번까지 다시 부른다. 끝내 실패하면 마지막 오류를 던진다. */
export async function retry<T>(run: () => Promise<T>, options: RetryOptions): Promise<T> {
  let last: unknown;
  for (let i = 0; i < options.times; i++) {
    try {
      return await run();
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
