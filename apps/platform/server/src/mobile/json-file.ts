import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';
import { writeFileAtomic } from '@forgestead/agent-core/platform/peer-file.ts';

/**
 * 허브 폴더의 JSON 파일 하나. 쓰기는 차례로 하고, 폴더는 0700, 파일은 0600 이다.
 * `dir` 이 null 이면 아무것도 읽고 쓰지 않는다(시험).
 */
export class JsonFile {
  readonly #file: string | null;
  #writing: Promise<void> = Promise.resolve();

  constructor(dir: string | null, name: string) {
    this.#file = dir === null ? null : join(dir, name);
    if (dir !== null) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
  }

  /** 읽은 값. 파일이 없거나 읽지 못하면 null(읽지 못한 것은 경고한다). */
  read(): unknown {
    if (this.#file === null || !existsSync(this.#file)) {
      return null;
    }
    try {
      return JSON.parse(readFileSync(this.#file, 'utf8')) as unknown;
    } catch (e) {
      log.warn(`파일을 읽지 못해 빈 값으로 시작합니다(${this.#file}): ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  write(value: unknown): void {
    const file = this.#file;
    if (file === null) {
      return;
    }
    const text = `${JSON.stringify(value, null, 2)}\n`;
    this.#writing = this.#writing
      .then(async () => {
        await writeFileAtomic(file, text);
        chmodSync(file, 0o600);
      })
      .catch((e: unknown) => log.error(`파일을 쓰지 못했습니다(${file}): ${e instanceof Error ? e.message : String(e)}`));
  }

  /** 밀린 쓰기가 끝날 때까지 기다린다(끄기, 시험). */
  flush(): Promise<void> {
    return this.#writing;
  }
}
