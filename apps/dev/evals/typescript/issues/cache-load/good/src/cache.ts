export interface CacheOptions {
  /** 담아 두는 개수의 상한. */
  readonly max: number;
  /** 넣은 뒤 이 시간이 지나면 없는 것으로 본다. */
  readonly ttlMs: number;
  readonly now?: () => number;
}

interface Entry<V> {
  readonly value: V;
  readonly expiresAt: number;
}

export interface LoadOptions {
  /** 이 호출만 취소한다. 함께 기다리는 다른 호출은 그대로다. */
  readonly signal?: AbortSignal;
}

/** 불러오는 중인 것 하나. */
interface Loading<V> {
  readonly result: Promise<V>;
  readonly abort: AbortController;
  waiting: number;
}

/** 가장 오래 쓰지 않은 것부터 버리는 캐시. */
export class Cache<K, V> {
  readonly #entries = new Map<K, Entry<V>>();
  /** 지금 이어받아도 되는 것만 있다. 낡았거나 모두 취소된 것은 뺀다. */
  readonly #loading = new Map<K, Loading<V>>();
  readonly #options: CacheOptions;

  constructor(options: CacheOptions) {
    this.#options = options;
  }

  get size(): number {
    return this.#entries.size;
  }

  get(key: K): V | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined || entry.expiresAt <= this.#now()) {
      return undefined;
    }
    return entry.value;
  }

  set(key: K, value: V): void {
    this.#loading.delete(key);
    if (this.#entries.size >= this.#options.max) {
      const oldest = this.#entries.keys().next();
      if (!oldest.done) {
        this.#entries.delete(oldest.value);
      }
    }
    this.#entries.set(key, { value, expiresAt: this.#now() + this.#options.ttlMs });
  }

  delete(key: K): void {
    this.#loading.delete(key);
    this.#entries.delete(key);
  }

  /** 있으면 그 값을, 없으면 불러와 담고 돌려준다. 동시에 부르면 한 번만 불러온다. */
  async load(key: K, loader: (signal: AbortSignal) => Promise<V>, options: LoadOptions = {}): Promise<V> {
    options.signal?.throwIfAborted();
    const value = this.get(key);
    if (value !== undefined) {
      return value;
    }
    const loading = this.#loading.get(key) ?? this.#start(key, loader);
    return this.#join(key, loading, options.signal);
  }

  #start(key: K, loader: (signal: AbortSignal) => Promise<V>): Loading<V> {
    const abort = new AbortController();
    // 등록한 뒤에 부른다. loader 가 곧바로 set 이나 delete 를 해도 낡은 것으로 가려진다
    const result = Promise.resolve().then(() => loader(abort.signal));
    const loading: Loading<V> = { result, abort, waiting: 0 };
    this.#loading.set(key, loading);
    result.then(
      (value) => {
        if (this.#loading.get(key) === loading) {
          this.set(key, value);
        }
      },
      () => {
        if (this.#loading.get(key) === loading) {
          this.#loading.delete(key);
        }
      },
    );
    return loading;
  }

  #join(key: K, loading: Loading<V>, signal: AbortSignal | undefined): Promise<V> {
    loading.waiting++;
    return new Promise((resolve, reject) => {
      const stop = () => {
        reject(signal?.reason);
        loading.waiting--;
        if (loading.waiting === 0) {
          if (this.#loading.get(key) === loading) {
            this.#loading.delete(key);
          }
          loading.abort.abort(signal?.reason);
        }
      };
      signal?.addEventListener('abort', stop, { once: true });
      loading.result.then(resolve, reject).finally(() => signal?.removeEventListener('abort', stop));
    });
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }
}
