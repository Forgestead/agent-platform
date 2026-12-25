import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { log } from '@forgestead/agent-core/log.ts';

import { NO_RULES, type PaceRules } from './api/pace.ts';
import { JsonFile } from './json-file.ts';
import { parseRules } from './pace/rules.ts';

export interface Settings {
  /** 비활성화한 플랫폼. 틀을 켤 때 켜지 않는다. 설치하면 쓰는 것이 기본이라 끈 것만 적는다. */
  readonly manual: readonly PlatformId[];
}

interface Saved extends Settings {
  /** 자동 진행의 규칙. 정한 적이 없으면 없다. */
  readonly pace?: unknown;
}

const isSettings = (raw: unknown): raw is Saved => Array.isArray((raw as { manual?: unknown } | null)?.manual);

/** 틀의 설정(`<home>/settings.json`). 바꾸면 바로 적용하고 차례로 쓴다. */
export class SettingsStore {
  readonly #file: JsonFile<Saved>;

  constructor(home: string) {
    this.#file = new JsonFile(home, 'settings.json', isSettings);
  }

  get(): Settings {
    const manual = this.#file.get()?.manual ?? [];
    return { manual: PLATFORMS.map((p) => p.id).filter((id) => manual.includes(id)) };
  }

  setEnabled(id: PlatformId, on: boolean): void {
    const others = this.get().manual.filter((p) => p !== id);
    this.#file.set({ ...this.#file.get(), manual: on ? others : [...others, id] });
  }

  pace(): PaceRules {
    const raw = this.#file.get()?.pace;
    if (raw === undefined) {
      return NO_RULES;
    }
    try {
      return parseRules(raw);
    } catch (e) {
      log.warn(`저장된 자동 진행 규칙을 읽지 못해 기본값을 씁니다: ${(e as Error).message}`);
      return NO_RULES;
    }
  }

  setPace(rules: PaceRules): void {
    this.#file.set({ ...this.get(), pace: rules });
  }

  /** 밀린 쓰기가 끝날 때까지 기다린다. */
  flush(): Promise<void> {
    return this.#file.flush();
  }
}
