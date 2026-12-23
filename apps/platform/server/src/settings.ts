import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { writeFileAtomic } from '@forgestead/agent-core/platform/peer-file.ts';

export interface Settings {
  /** 틀을 켤 때 함께 켜지 않을 플랫폼. 새로 설치한 것은 켜는 쪽이 기본이라 끈 것만 적는다. */
  readonly manual: readonly PlatformId[];
}

/** 틀의 설정(`<home>/settings.json`). 바꾸면 바로 적용하고 차례로 쓴다. */
export class SettingsStore {
  readonly #file: string;
  #value: Settings;
  #writing: Promise<void> = Promise.resolve();

  constructor(home: string) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    this.#file = join(home, 'settings.json');
    this.#value = read(this.#file);
  }

  get(): Settings {
    return this.#value;
  }

  setAutostart(id: PlatformId, on: boolean): void {
    const others = this.#value.manual.filter((p) => p !== id);
    this.#value = { ...this.#value, manual: on ? others : [...others, id] };
    const text = `${JSON.stringify(this.#value, null, 2)}\n`;
    this.#writing = this.#writing
      .then(() => writeFileAtomic(this.#file, text))
      .catch((e: unknown) => log.error(`설정을 쓰지 못했습니다(${this.#file}): ${String(e)}`));
  }

  /** 밀린 쓰기가 끝날 때까지 기다린다. */
  flush(): Promise<void> {
    return this.#writing;
  }
}

function read(file: string): Settings {
  let raw: unknown = null;
  if (existsSync(file)) {
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      log.warn(`설정 파일을 읽지 못해 기본값으로 시작합니다(${file}): ${String(e)}`);
    }
  }
  const manual = (raw as { manual?: unknown } | null)?.manual;
  return { manual: PLATFORMS.map((p) => p.id).filter((id) => Array.isArray(manual) && manual.includes(id)) };
}
