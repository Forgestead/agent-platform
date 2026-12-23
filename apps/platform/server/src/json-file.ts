import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';
import { writeFileAtomic } from '@forgestead/agent-core/platform/peer-file.ts';

/** 틀의 홈에 두는 JSON 파일 하나. 바꾸면 바로 적용하고 차례로 쓴다. 읽지 못하면 null 에서 시작한다. */
export class JsonFile<T> {
  readonly #path: string;
  #value: T | null;
  #writing: Promise<void> = Promise.resolve();

  constructor(home: string, name: string, valid: (raw: unknown) => raw is T) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    this.#path = join(home, name);
    this.#value = this.#read(valid);
  }

  get(): T | null {
    return this.#value;
  }

  set(value: T): void {
    this.#value = value;
    const text = `${JSON.stringify(value)}\n`;
    this.#writing = this.#writing
      .then(() => writeFileAtomic(this.#path, text))
      .catch((e: unknown) => log.error(`파일을 쓰지 못했습니다(${this.#path}): ${String(e)}`));
  }

  /** 밀린 쓰기가 끝날 때까지 기다린다. */
  flush(): Promise<void> {
    return this.#writing;
  }

  #read(valid: (raw: unknown) => raw is T): T | null {
    if (!existsSync(this.#path)) {
      return null;
    }
    try {
      const raw: unknown = JSON.parse(readFileSync(this.#path, 'utf8'));
      if (valid(raw)) {
        return raw;
      }
      log.warn(`파일의 형식이 달라 새로 시작합니다(${this.#path})`);
    } catch (e) {
      log.warn(`파일을 읽지 못해 새로 시작합니다(${this.#path}): ${String(e)}`);
    }
    return null;
  }
}
