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

/** 가장 오래 쓰지 않은 것부터 버리는 캐시. */
export class Cache<K, V> {
  readonly #entries = new Map<K, Entry<V>>();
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
    if (this.#entries.size >= this.#options.max) {
      const oldest = this.#entries.keys().next();
      if (!oldest.done) {
        this.#entries.delete(oldest.value);
      }
    }
    this.#entries.set(key, { value, expiresAt: this.#now() + this.#options.ttlMs });
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }
}
