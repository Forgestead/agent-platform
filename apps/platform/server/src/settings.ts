import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';

import { JsonFile } from './json-file.ts';

export interface Settings {
  /** 비활성화한 플랫폼. 틀을 켤 때 켜지 않는다. 설치하면 쓰는 것이 기본이라 끈 것만 적는다. */
  readonly manual: readonly PlatformId[];
}

const isSettings = (raw: unknown): raw is Settings => Array.isArray((raw as { manual?: unknown } | null)?.manual);

/** 틀의 설정(`<home>/settings.json`). 바꾸면 바로 적용하고 차례로 쓴다. */
export class SettingsStore {
  readonly #file: JsonFile<Settings>;

  constructor(home: string) {
    this.#file = new JsonFile(home, 'settings.json', isSettings);
  }

  get(): Settings {
    const manual = this.#file.get()?.manual ?? [];
    return { manual: PLATFORMS.map((p) => p.id).filter((id) => manual.includes(id)) };
  }

  setEnabled(id: PlatformId, on: boolean): void {
    const others = this.get().manual.filter((p) => p !== id);
    this.#file.set({ manual: on ? others : [...others, id] });
  }

  /** 밀린 쓰기가 끝날 때까지 기다린다. */
  flush(): Promise<void> {
    return this.#file.flush();
  }
}
