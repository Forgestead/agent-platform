import { expect, test, vi } from 'vitest';

import { Cache } from '../src/index';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise((done) => setTimeout(done));

/** 부를 때마다 하나씩 남겨 두고 나중에 끝내는 loader. */
function manual() {
  const calls: (ReturnType<typeof deferred<number>> & { signal: AbortSignal })[] = [];
  const loader = vi.fn((signal: AbortSignal) => {
    const call = { ...deferred<number>(), signal };
    calls.push(call);
    return call.promise;
  });
  return { calls, loader };
}

const make = (now?: () => number) => new Cache<string, number>({ max: 10, ttlMs: 100, ...(now === undefined ? {} : { now }) });

test('없으면 불러와 담고, 있으면 부르지 않는다', async () => {
  let now = 0;
  const cache = make(() => now);
  const { calls, loader } = manual();
  const first = cache.load('a', loader);
  await settle();
  now = 50;
  calls[0]!.resolve(1);
  expect(await first).toBe(1);
  now = 149; // 담은 때부터 센다
  expect(await cache.load('a', loader)).toBe(1);
  expect(cache.get('a')).toBe(1);
  expect(loader).toHaveBeenCalledTimes(1);
  now = 150;
  void cache.load('a', loader);
  await settle();
  expect(loader).toHaveBeenCalledTimes(2);
  calls[1]!.resolve(2);
});

test('동시에 부르면 한 번만 불러온다. 다른 키는 따로다', async () => {
  const cache = make();
  const { calls, loader } = manual();
  const both = [cache.load('a', loader), cache.load('a', loader)];
  const other = cache.load('b', loader);
  await settle();
  expect(loader).toHaveBeenCalledTimes(2);
  calls[0]!.resolve(1);
  calls[1]!.resolve(2);
  expect(await Promise.all([...both, other])).toEqual([1, 1, 2]);
});

test('실패는 함께 받고 담지 않는다', async () => {
  const cache = make();
  const { calls, loader } = manual();
  const both = Promise.allSettled([cache.load('a', loader), cache.load('a', loader)]);
  await settle();
  const error = new Error('끊김');
  calls[0]!.reject(error);
  expect(await both).toEqual([
    { status: 'rejected', reason: error },
    { status: 'rejected', reason: error },
  ]);
  const again = cache.load('a', loader);
  await settle();
  calls[1]!.resolve(3);
  expect(await again).toBe(3);
});

test('바로 던져도 거부로 받고, 다음에는 새로 부른다', async () => {
  const cache = make();
  const error = new Error('바로');
  await expect(
    cache.load('a', () => {
      throw error;
    }),
  ).rejects.toBe(error);
  expect(await cache.load('a', async () => 4)).toBe(4);
});

test('취소한 호출만 바로 끝난다', async () => {
  const cache = make();
  const { calls, loader } = manual();
  const abort = new AbortController();
  const reason = new Error('그만');
  const cancelled = cache.load('a', loader, { signal: abort.signal });
  await settle();
  const waiting = cache.load('a', loader);
  await settle();
  abort.abort(reason);
  await expect(cancelled).rejects.toBe(reason);
  expect(calls[0]!.signal.aborted).toBe(false);
  calls[0]!.resolve(1);
  expect(await waiting).toBe(1);
  expect(cache.get('a')).toBe(1);
});

test('모두 취소하면 loader 도 취소되고, 그 뒤의 호출은 새로 부른다', async () => {
  const cache = make();
  const { calls, loader } = manual();
  const one = new AbortController();
  const two = new AbortController();
  const both = Promise.allSettled([cache.load('a', loader, { signal: one.signal }), cache.load('a', loader, { signal: two.signal })]);
  await settle();
  one.abort(new Error('1'));
  await settle();
  expect(calls[0]!.signal.aborted).toBe(false);
  two.abort(new Error('2'));
  await settle();
  expect(calls[0]!.signal.aborted).toBe(true);
  const next = cache.load('a', loader);
  await settle();
  expect(loader).toHaveBeenCalledTimes(2);
  calls[0]!.reject(new Error('멈춤')); // 기다리는 곳이 없는 거부
  await both;
  await settle();
  // 앞의 것이 끝나도 새로 부르는 중인 것은 그대로 함께 기다린다
  const joined = cache.load('a', loader);
  await settle();
  expect(loader).toHaveBeenCalledTimes(2);
  calls[1]!.resolve(5);
  expect(await Promise.all([next, joined])).toEqual([5, 5]);
});

test('이미 취소됐으면 부르지 않고, 함께 기다리던 것도 건드리지 않는다', async () => {
  const cache = make();
  const { calls, loader } = manual();
  const reason = new Error('그만');
  await expect(cache.load('a', loader, { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
  expect(loader).not.toHaveBeenCalled();
  const waiting = cache.load('a', loader);
  await settle();
  await expect(cache.load('a', loader, { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
  expect(calls[0]!.signal.aborted).toBe(false);
  calls[0]!.resolve(1);
  expect(await waiting).toBe(1);
});

test('불러오는 중에 set 하면 그 값이 남는다', async () => {
  const cache = make();
  const { calls, loader } = manual();
  const waiting = cache.load('a', loader);
  await settle();
  cache.set('a', 9);
  expect(await cache.load('a', loader)).toBe(9);
  calls[0]!.resolve(1);
  expect(await waiting).toBe(1);
  expect(cache.get('a')).toBe(9);
  expect(loader).toHaveBeenCalledTimes(1);
});

test('불러오는 중에 delete 하면 되살아나지 않고, 새로 부른 것은 따로 간다', async () => {
  const cache = make();
  const { calls, loader } = manual();
  const old = cache.load('a', loader);
  await settle();
  cache.delete('a');
  const fresh = cache.load('a', loader);
  await settle();
  expect(loader).toHaveBeenCalledTimes(2);
  calls[0]!.resolve(1);
  expect(await old).toBe(1);
  expect(cache.get('a')).toBeUndefined();
  const joined = cache.load('a', loader);
  await settle();
  expect(loader).toHaveBeenCalledTimes(2);
  calls[1]!.resolve(2);
  expect(await Promise.all([fresh, joined])).toEqual([2, 2]);
  expect(cache.get('a')).toBe(2);
});

test('loader 가 곧바로 set 하거나 delete 해도 낡은 결과를 담지 않는다', async () => {
  const cache = make();
  const set = cache.load('a', async () => {
    cache.set('a', 9);
    return 1;
  });
  expect(await set).toBe(1);
  expect(cache.get('a')).toBe(9);
  const deleted = cache.load('b', async () => {
    cache.delete('b');
    return 1;
  });
  expect(await deleted).toBe(1);
  expect(cache.get('b')).toBeUndefined();
});

test('delete 는 담긴 값을 지운다', () => {
  const cache = make();
  cache.set('a', 1);
  cache.delete('a');
  expect(cache.get('a')).toBeUndefined();
  expect(cache.size).toBe(0);
});

test('끝난 뒤 리스너를 남기지 않는다', async () => {
  const cache = make();
  const { signal } = new AbortController();
  let live = 0;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = ((type: string, fn: EventListener, options?: AddEventListenerOptions) => {
    live++;
    options?.signal?.addEventListener('abort', () => live--);
    add(type, fn, options);
  }) as typeof signal.addEventListener;
  signal.removeEventListener = ((type: string, fn: EventListener) => {
    live--;
    remove(type, fn);
  }) as typeof signal.removeEventListener;
  await cache.load('a', async () => 1, { signal });
  await cache.load('a', async () => 1, { signal });
  await cache.load('b', () => Promise.reject(new Error('끊김')), { signal }).catch(() => undefined);
  await settle();
  expect(live).toBeLessThanOrEqual(0);
});
