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
    this.#dropExpired();
    return this.#entries.size;
  }

  get(key: K): V | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined || entry.expiresAt <= this.#now()) {
      return undefined;
    }
    // Map 은 넣은 순서를 지킨다: 다시 넣어 가장 최근 자리로 옮긴다
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  set(key: K, value: V): void {
    this.#entries.delete(key);
    this.#dropExpired();
    if (this.#entries.size >= this.#options.max) {
      const oldest = this.#entries.keys().next();
      if (!oldest.done) {
        this.#entries.delete(oldest.value);
      }
    }
    this.#entries.set(key, { value, expiresAt: this.#now() + this.#options.ttlMs });
  }

  #dropExpired(): void {
    const now = this.#now();
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= now) {
        this.#entries.delete(key);
      }
    }
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }
}
