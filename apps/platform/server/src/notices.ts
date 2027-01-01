import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import type { Accent, Manifest } from '@forgestead/contract/manifest.ts';
import type { Notice, Status } from '@forgestead/contract/status.ts';

import { JsonFile } from './json-file.ts';

/** 플랫폼마다 남기는 틀의 알림 수 */
const EVENTS_MAX = 60;

/** 플랫폼에게서 마지막으로 받은 것. 꺼져 있거나 틀을 다시 켠 뒤에도 아이콘, 색, 알림을 보인다. */
interface Seen {
  readonly icon: string;
  readonly accent: Accent | null;
  readonly notices: readonly Notice[];
}

interface Saved {
  /** 틀이 남긴 알림: 활성화, 설치, 비정상 종료. 새것부터 */
  readonly events: Partial<Record<PlatformId, readonly Notice[]>>;
  readonly seen: Partial<Record<PlatformId, Seen>>;
}

const EMPTY: Saved = { events: {}, seen: {} };

const isSaved = (raw: unknown): raw is Saved => {
  const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  return (
    isMap(raw) &&
    isMap(raw.events) &&
    isMap(raw.seen) &&
    Object.values(raw.events).every(Array.isArray) &&
    Object.values(raw.seen).every((s) => isMap(s) && Array.isArray(s.notices))
  );
};

/** 일의 알림은 플랫폼이 자기 기록에서 만들고, 플랫폼 자체의 일(활성화, 설치, 비정상 종료)은 틀이 `<home>/notices.json` 에 남긴다. */
export class Notices {
  readonly #file: JsonFile<Saved>;

  constructor(home: string) {
    this.#file = new JsonFile(home, 'notices.json', isSaved);
  }

  /** `what` 은 「활성화됨」처럼 플랫폼 이름 뒤에 붙는 글이다. */
  add(platform: PlatformId, level: Notice['level'], what: string): void {
    const saved = this.#saved();
    const label = PLATFORMS.find((p) => p.id === platform)!.label;
    const event: Notice = {
      id: `shell-${crypto.randomUUID()}`,
      title: `${label} 플랫폼 ${what}`,
      href: '/settings#platforms',
      at: new Date().toISOString(),
      level,
      push: null,
    };
    this.#file.set({ ...saved, events: { ...saved.events, [platform]: [event, ...(saved.events[platform] ?? [])].slice(0, EVENTS_MAX) } });
  }

  /** 켜져 있을 때 받은 것을 기억한다. 바뀌었을 때만 쓴다. `status` 의 주소는 이미 틀의 주소여야 한다. */
  remember(platform: PlatformId, manifest: Manifest, status: Status): void {
    const saved = this.#saved();
    const seen: Seen = { icon: manifest.icon, accent: manifest.accent ?? null, notices: status.notices };
    if (JSON.stringify(saved.seen[platform]) !== JSON.stringify(seen)) {
      this.#file.set({ ...saved, seen: { ...saved.seen, [platform]: seen } });
    }
  }

  seen(platform: PlatformId): Seen | null {
    return this.#saved().seen[platform] ?? null;
  }

  /** 그 플랫폼의 알림: 플랫폼이 알려 준 것과 틀이 남긴 것. 새것부터 */
  of(platform: PlatformId): Notice[] {
    const { events, seen } = this.#saved();
    return [...(events[platform] ?? []), ...(seen[platform]?.notices ?? [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }

  flush(): Promise<void> {
    return this.#file.flush();
  }

  #saved(): Saved {
    return this.#file.get() ?? EMPTY;
  }
}
