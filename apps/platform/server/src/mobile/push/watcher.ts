import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { log } from '@forgestead/agent-core/log.ts';
import type { PushKind } from '@forgestead/contract/status.ts';

import type { PushPayload } from '../../api/mobile.ts';
import type { DeviceStore } from '../devices/store.ts';
import type { PushMessage, PushSender } from './web-push.ts';

/**
 * 확인, 작업 알림. 플랫폼에서 사람의 확인을 기다리는 일이나 알릴 것이 새로 생기면, 알림을 켠 승인 기기에 푸시를 보낸다.
 * 무엇을 어떤 글로 알릴지는 플랫폼이 상태(`@forgestead/contract/status.ts`)로 정한다({@link StatusSource}).
 *
 * - 플랫폼마다 따로 기억한다. 틀이 켜진 뒤(또는 알림을 켠 기기가 생긴 뒤) 플랫폼마다 처음 읽은 목록은 알리지 않는다
 *   (틀을 다시 띄울 때마다 같은 알림이 오지 않게).
 * - 같은 id 가 다시 보이면 알리지 않는다. 같은 일도 단계가 바뀌면(설계 -> 변경) 플랫폼이 다른 id 를 준다.
 * - 알림 글에는 갈래별 건수만 넣는다. 저장소 이름, 이슈와 작업 제목은 잠금 화면에 보이므로 넣지 않는다.
 */

/** 알릴 거리 하나 */
export interface WaitingItem {
  readonly id: string;
  readonly kind: PushKind;
  /** 알림에 건수와 함께 적을 갈래(`설계 확인`) */
  readonly label: string;
}

export interface WaitingSource {
  readonly platform: PlatformId;
  /** 지금 목록. 플랫폼이 꺼졌으면 null(그때는 기억한 목록을 그대로 둔다). 읽지 못하면 던진다. */
  waiting(): Promise<readonly WaitingItem[] | null>;
}

export const PUSH_INTERVAL_MS = 15_000;

const HEADS: Readonly<Record<PushKind, string>> = {
  confirm: '확인할 일이 생겼습니다',
  done: '작업이 끝났습니다',
  note: '알림이 있습니다',
};

const nameOf = (id: PlatformId): string => PLATFORMS.find((p) => p.id === id)!.name;

/** 새로 생긴 알릴 거리들에 대한 알림 글. 갈래별 건수만 적는다(확인할 것을 먼저). */
export function pushText(platform: PlatformId, fresh: readonly WaitingItem[]): { title: string; body: string } {
  const lines = (['confirm', 'done', 'note'] as const).flatMap((kind) => {
    const counts = new Map<string, number>();
    for (const w of fresh.filter((x) => x.kind === kind)) {
      counts.set(w.label, (counts.get(w.label) ?? 0) + 1);
    }
    return counts.size === 0 ? [] : [`${HEADS[kind]}(${[...counts].map(([label, n]) => `${label} ${n}건`).join(', ')}).`];
  });
  return { title: nameOf(platform), body: lines.join(' ') };
}

/** 알림 한 통. 확인할 일이면 홈의 「확인할 일」을, 끝난 작업이면 그 플랫폼 화면을, 오류와 안내면 개발의 알림 목록을 연다. */
export function pushPayload(platform: PlatformId, fresh: readonly WaitingItem[]): PushPayload {
  const kinds = new Set(fresh.map((w) => w.kind));
  const kind: PushKind = kinds.has('confirm') ? 'confirm' : kinds.has('note') ? 'note' : 'done';
  // 폰에 알림 목록 화면이 있는 플랫폼은 지금 개발뿐이다
  const url = kind === 'confirm' ? '/#/' : kind === 'note' && platform === 'dev' ? '/#/dev/notices' : `/#/${platform}`;
  return { ...pushText(platform, fresh), url, tag: `${platform}-${kind}` };
}

export class PushWatcher {
  readonly #store: DeviceStore;
  readonly #sources: readonly WaitingSource[];
  readonly #sender: PushSender;
  /** 제품마다 기억한 목록. 없으면 아직 한 번도 읽지 못했다(첫 읽기는 알리지 않는다) */
  readonly #known = new Map<PlatformId, Set<string>>();
  /** 마지막으로 남긴 읽기 실패. 같은 까닭을 볼 때마다 적지 않는다 */
  readonly #failed = new Map<PlatformId, string>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;

  constructor(store: DeviceStore, sources: readonly WaitingSource[], sender: PushSender) {
    this.#store = store;
    this.#sources = sources;
    this.#sender = sender;
  }

  /** 한 번 본다. 보낸 알림 수를 돌려준다(시험). 던지지 않는다. */
  async tick(): Promise<number> {
    const targets = this.#store.list().filter((d) => d.status === 'active' && d.push !== null);
    if (targets.length === 0) {
      // 받을 기기가 없으면 제품을 묻지 않는다. 기기가 알림을 켠 뒤의 첫 읽기는 다시 기준이 된다
      this.#known.clear();
      return 0;
    }
    const messages: PushMessage[] = [];
    for (const source of this.#sources) {
      const fresh = await this.#fresh(source);
      if (fresh.length === 0) {
        continue;
      }
      for (const d of targets) {
        const wanted = fresh.filter((w) => !d.pushMuted.includes(w.kind));
        if (wanted.length > 0) {
          messages.push({ to: d.push!, payload: pushPayload(source.platform, wanted) });
        }
      }
    }
    if (messages.length === 0) {
      return 0;
    }
    try {
      const result = await this.#sender.send(messages);
      for (const endpoint of new Set(result.gone)) {
        for (const d of this.#store.list().filter((x) => x.push?.endpoint === endpoint)) {
          this.#store.setPush(d.id, null);
          log.info(`더는 없는 알림 구독이라 삭제했습니다: ${d.id}`);
        }
      }
      return result.sent;
    } catch (e) {
      log.warn(`푸시 알림을 보내지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      return 0;
    }
  }

  /** 한 제품의 새 알릴 거리. 읽지 못하면 기억을 그대로 두고 빈 목록 */
  async #fresh(source: WaitingSource): Promise<readonly WaitingItem[]> {
    let items: readonly WaitingItem[] | null;
    try {
      items = await source.waiting();
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (this.#failed.get(source.platform) !== why) {
        this.#failed.set(source.platform, why);
        log.warn(`${nameOf(source.platform)}의 알릴 거리를 불러오지 못했습니다: ${why}`);
      }
      return [];
    }
    this.#failed.delete(source.platform);
    if (items === null) {
      return [];
    }
    const known = this.#known.get(source.platform);
    this.#known.set(source.platform, new Set(items.map((w) => w.id)));
    return known === undefined ? [] : items.filter((w) => !known.has(w.id));
  }

  /** `intervalMs` 마다 본다. 한 번이 끝난 뒤 다음을 잡는다(겹치지 않게). */
  start(intervalMs: number = PUSH_INTERVAL_MS): void {
    const loop = async (): Promise<void> => {
      await this.tick();
      if (!this.#stopped) {
        this.#timer = setTimeout(() => void loop(), intervalMs);
      }
    };
    this.#timer = setTimeout(() => void loop(), 0);
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }
}
