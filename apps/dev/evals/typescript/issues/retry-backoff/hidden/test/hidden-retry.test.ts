import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { retry } from "../src/index";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const failing = () =>
  vi.fn<() => Promise<string>>().mockRejectedValue(new Error("실패"));

/** `ms` 를 하나씩 보내며 `run` 이 불린 시각을 적는다. */
async function callTimes(
  run: ReturnType<typeof failing>,
  ms: number,
): Promise<number[]> {
  const at: number[] = [];
  for (let t = 0; t <= ms; t++) {
    await vi.advanceTimersByTimeAsync(t === 0 ? 0 : 1);
    while (at.length < run.mock.calls.length) {
      at.push(t);
    }
  }
  return at;
}

/** 붙인 리스너와 뗀 리스너의 수(once 로 불린 것은 뗀 것으로 본다). */
function watch(signal: AbortSignal): () => number {
  const live = new Set<unknown>();
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = ((
    type: string,
    fn: EventListener,
    options?: AddEventListenerOptions,
  ) => {
    live.add(fn);
    options?.signal?.addEventListener("abort", () => live.delete(fn));
    add(type, fn, options);
  }) as typeof signal.addEventListener;
  signal.removeEventListener = ((type: string, fn: EventListener) => {
    live.delete(fn);
    remove(type, fn);
  }) as typeof signal.removeEventListener;
  return () => live.size;
}

test("기다리는 시간은 두 배씩 늘고 상한에서 멈춘다", async () => {
  const run = failing();
  const done = retry(run, { times: 5, baseDelayMs: 10, maxDelayMs: 25 }).catch(
    (e: Error) => e.message,
  );
  expect(await callTimes(run, 100)).toEqual([0, 10, 30, 55, 80]);
  expect(await done).toBe("실패");
});

test("상한이 없으면 계속 두 배다", async () => {
  const run = failing();
  void retry(run, { times: 4, baseDelayMs: 10 }).catch(() => undefined);
  expect(await callTimes(run, 100)).toEqual([0, 10, 30, 70]);
});

test("마지막 실패 뒤에는 기다리지 않는다", async () => {
  const run = failing();
  let ended = false;
  void retry(run, { times: 2, baseDelayMs: 10 }).catch(() => {
    ended = true;
  });
  await vi.advanceTimersByTimeAsync(10);
  expect(ended).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test("생략하면 바로 다시 부른다", async () => {
  const run = failing();
  void retry(run, { times: 3 }).catch(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
  expect(run).toHaveBeenCalledTimes(3);
});

test("기다리는 중에 취소하면 바로 끝난다", async () => {
  const run = failing();
  const abort = new AbortController();
  const listeners = watch(abort.signal);
  const reason = new Error("그만");
  let thrown: unknown;
  void retry(run, { times: 3, baseDelayMs: 1000, signal: abort.signal }).catch(
    (e: unknown) => {
      thrown = e;
    },
  );
  await vi.advanceTimersByTimeAsync(5);
  abort.abort(reason);
  await vi.advanceTimersByTimeAsync(0);
  expect(thrown).toBe(reason);
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(5000);
  expect(run).toHaveBeenCalledTimes(1);
  expect(listeners()).toBeLessThanOrEqual(1); // once 로 붙인 것은 이미 불렸다
});

test("이미 취소됐으면 부르지 않는다", async () => {
  const run = failing();
  const reason = new Error("그만");
  await expect(
    retry(run, { times: 3, signal: AbortSignal.abort(reason) }),
  ).rejects.toBe(reason);
  expect(run).not.toHaveBeenCalled();
});

test("기다림 없이 다시 부를 때도 취소를 본다", async () => {
  const abort = new AbortController();
  const reason = new Error("그만");
  const run = vi.fn(async (): Promise<string> => {
    abort.abort(reason);
    throw new Error("실패");
  });
  await expect(retry(run, { times: 3, signal: abort.signal })).rejects.toBe(
    reason,
  );
  expect(run).toHaveBeenCalledTimes(1);
});

test("부르는 도중에 취소되면 실패한 뒤 기다리지 않는다", async () => {
  const abort = new AbortController();
  const reason = new Error("그만");
  const run = vi.fn(async (): Promise<string> => {
    abort.abort(reason);
    throw new Error("실패");
  });
  let thrown: unknown;
  void retry(run, { times: 3, baseDelayMs: 1000, signal: abort.signal }).catch(
    (e: unknown) => {
      thrown = e;
    },
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(thrown).toBe(reason);
  expect(run).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test("끝난 뒤 리스너를 남기지 않는다", async () => {
  const abort = new AbortController();
  const listeners = watch(abort.signal);
  const run = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new Error("1"))
    .mockRejectedValueOnce(new Error("2"))
    .mockResolvedValue("됨");
  const done = retry(run, { times: 3, baseDelayMs: 10, signal: abort.signal });
  await vi.advanceTimersByTimeAsync(100);
  expect(await done).toBe("됨");
  expect(listeners()).toBe(0);
});
