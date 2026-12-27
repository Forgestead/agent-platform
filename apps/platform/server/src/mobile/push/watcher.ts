import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { log } from '@forgestead/agent-core/log.ts';
import type { PushKind } from '@forgestead/contract/status.ts';

import type { PushPayload } from '../../api/mobile.ts';
import type { DeviceStore } from '../devices/store.ts';
import { deliver } from './deliver.ts';
import type { PushMessage, PushSender } from './web-push.ts';

/**
 * 확인, 작업 알림. 플랫폼에서 사람의 확인을 기다리는 일이나 알릴 것이 새로 생기면, 알림을 켠 승인 기기에 푸시를 보낸다.
 * 무엇을 어떤 글로 알릴지는 플랫폼이 상태(`@forgestead/contract/status.ts`)로 정한다({@link StatusSource}).
 *
 * - 플랫폼마다 따로 기억한다. 틀이 켜진 뒤(또는 알림을 켠 기기가 생긴 뒤) 플랫폼마다 처음 읽은 목록은 알리지 않는다
 *   (틀을 다시 띄울 때마다 같은 알림이 오지 않게).
 * - 같은 id 가 다시 보이면 알리지 않는다. 같은 일도 단계가 바뀌면(설계 -> 변경) 플랫폼이 다른 id 를 준다.
 * - 알림 글에는 어떤 일인지 알 수 있게 제목을 넣는다. 내용은 기기의 열쇠로 암호화해 푸시 서비스는 읽지 못하고, 잠금 화면에는 보인다.
 */

/** 알릴 거리 하나 */
export interface WaitingItem {
  readonly id: string;
  readonly kind: PushKind;
  /** 알림에 적을 한 줄(`분석: 논문 제목 완료`) */
  readonly text: string;
  /** 그 일이 보이는 PC 화면(플랫폼 안의 경로) */
  readonly href: string;
}

export interface WaitingSource {
  readonly platform: PlatformId;
  /** 지금 목록. 플랫폼이 꺼졌으면 null(그때는 기억한 목록을 그대로 둔다). 읽지 못하면 던진다. */
  waiting(): Promise<readonly WaitingItem[] | null>;
}

export const PUSH_INTERVAL_MS = 15_000;

/** 한 통에 적는 줄 수. 넘으면 나머지는 건수로 적는다 */
const LINES_MAX = 3;

/** 여는 화면의 종류를 정하는 차례이자 적는 차례. 확인할 것이 먼저다 */
const KINDS: readonly PushKind[] = ['confirm', 'done', 'note'];

/**
 * iPhone 과 Mac 의 웹 푸시는 알림 아이콘을 바꾸지 못하고 늘 앱 아이콘을 보인다. 그 기기에는 제목 앞에 플랫폼의 색을 붙인다.
 * 포인트 색(`phone/src/styles/theme.css`)에 가장 가까운 동그라미다.
 */
const MARKS: Readonly<Record<PlatformId, string>> = { dev: '🟣', research: '🔵', video: '🔴' };
const APPLE_PUSH = 'web.push.apple.com';

const nameOf = (id: PlatformId): string => PLATFORMS.find((p) => p.id === id)!.name;

/** 알림 글. 제목은 플랫폼 이름(`Research`), 본문은 한 줄에 하나씩. */
export function pushText(platform: PlatformId, fresh: readonly WaitingItem[]): { title: string; body: string } {
  const lines = KINDS.flatMap((kind) => fresh.filter((w) => w.kind === kind).map((w) => w.text));
  const more = lines.length - LINES_MAX;
  return {
    title: nameOf(platform).replace(/ Agent$/, ''),
    body: [...lines.slice(0, LINES_MAX), ...(more > 0 ? [`외 ${more}건`] : [])].join('\n'),
  };
}

/**
 * 알림 한 통. 하나를 알리면 그 일의 화면을 연다. 어느 화면인지는 폰이 고른다(`phone/src/lib/open.ts`). 여럿이면 확인할 일은 홈의
 * 「확인할 일」을, 끝난 작업은 그 플랫폼 화면을, 오류와 안내는 개발의 알림 목록을 연다.
 * 알림마다 다른 일을 적으므로 `tag` 를 알림마다 다르게 준다. 같으면 뒤의 알림이 앞의 것을 지운다.
 */
export function pushPayload(platform: PlatformId, fresh: readonly WaitingItem[], endpoint: string): PushPayload {
  const kinds = new Set(fresh.map((w) => w.kind));
  const kind: PushKind = kinds.has('confirm') ? 'confirm' : kinds.has('note') ? 'note' : 'done';
  // 폰에 알림 목록 화면이 있는 플랫폼은 지금 개발뿐이다
  const list = kind === 'confirm' ? '/#/' : kind === 'note' && platform === 'dev' ? '/#/dev/notices' : `/#/${platform}`;
  const [one] = fresh;
  const url =
    one !== undefined && fresh.length === 1 ? `/#/${platform}/open/${encodeURIComponent(one.id)}/${encodeURIComponent(one.href)}` : list;
  const { title, body } = pushText(platform, fresh);
  const apple = new URL(endpoint).hostname === APPLE_PUSH;
  return {
    title: apple ? `${MARKS[platform]} ${title}` : title,
    body,
    url,
    tag: `${platform}-${fresh[0]?.id ?? kind}`,
    icon: `/notice-${platform}.png`,
  };
}

export class PushWatcher {
  readonly #store: DeviceStore;
  readonly #sources: readonly WaitingSource[];
  readonly #sender: PushSender;
  readonly #now: () => number;
  /** 제품마다 기억한 목록. 없으면 아직 한 번도 읽지 못했다(첫 읽기는 알리지 않는다) */
  readonly #known = new Map<PlatformId, Set<string>>();
  /** 마지막으로 남긴 읽기 실패. 같은 까닭을 볼 때마다 적지 않는다 */
  readonly #failed = new Map<PlatformId, string>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;

  constructor(store: DeviceStore, sources: readonly WaitingSource[], sender: PushSender, now: () => number = Date.now) {
    this.#store = store;
    this.#sources = sources;
    this.#sender = sender;
    this.#now = now;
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
          messages.push({ to: d.push!, payload: pushPayload(source.platform, wanted, d.push!.endpoint) });
        }
      }
    }
    if (messages.length === 0) {
      return 0;
    }
    return deliver(this.#store, this.#sender, messages, this.#now());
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
