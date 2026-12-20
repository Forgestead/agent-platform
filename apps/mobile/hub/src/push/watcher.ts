import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { log } from '@forgestead/agent-core/log.ts';
import type { PushData } from '../api/hub.ts';
import type { DeviceStore } from '../devices/store.ts';
import type { PushMessage, PushSender } from './expo-push.ts';

/**
 * 확인, 작업 알림. 제품에서 사람의 확인을 기다리는 일이나 끝난 작업이 새로 생기면, 알림을 켠 승인 기기에 푸시를 보낸다.
 * dev 는 이슈 확인 대기(설계, 변경, 병합), research 와 video 는 끝난 작업(그중 승인을 기다리게 되는 것은 따로 센다)이다.
 *
 * - 제품마다 따로 기억한다. 허브가 켜진 뒤(또는 알림을 켠 기기가 생긴 뒤) 제품마다 처음 읽은 목록은 알리지 않는다
 *   (허브를 다시 띄울 때마다 같은 알림이 오지 않게).
 * - 같은 (id, 상태)가 다시 보이면 알리지 않는다. 상태가 바뀌면(설계 -> 변경) 새로 알린다.
 * - 알림 글에는 종류별 건수만 넣는다. 저장소 이름, 이슈와 작업 제목은 Expo, Apple, Google 을 지나므로 넣지 않는다.
 */

/** 알릴 거리 하나(dev 는 세션 id 와 단계, research, video 는 작업 id 와 상태) */
export interface WaitingItem {
  readonly platform: PlatformId;
  readonly id: number;
  readonly state: string;
}

export interface WaitingSource {
  readonly platform: PlatformId;
  /** 지금 목록. 제품이 꺼졌거나 읽지 못하면 null(그때는 기억한 목록을 그대로 둔다). */
  waiting(): Promise<readonly WaitingItem[] | null>;
}

export const PUSH_INTERVAL_MS = 15_000;

const TITLES: Readonly<Record<PlatformId, string>> = {
  dev: 'Dev Agent 확인 대기',
  research: 'Research Agent',
  video: 'Video Agent',
};

/** 사람의 확인을 기다리는 상태의 라벨 */
const CONFIRM_LABELS: Readonly<Record<string, string>> = {
  DESIGN_WAIT: '설계',
  REVIEW_WAIT: '변경',
  MERGE_WAIT: '병합',
  PLAN_READY: '실험 계획 승인',
  REVIEW_READY: '판 승인',
};

/** 끝난 작업 상태의 라벨 */
const DONE_LABELS: Readonly<Record<string, string>> = {
  DONE: '완료',
  FAILED: '실패',
};

const keyOf = (w: WaitingItem): string => `${w.id}:${w.state}`;

/** 새로 생긴 알릴 거리들에 대한 알림 글. 종류별 건수만 적는다(확인할 것을 먼저). */
export function pushText(platform: PlatformId, fresh: readonly WaitingItem[]): { title: string; body: string } {
  const confirm = new Map<string, number>();
  const done = new Map<string, number>();
  for (const w of fresh) {
    const doneLabel = DONE_LABELS[w.state];
    if (doneLabel !== undefined && platform !== 'dev') {
      done.set(doneLabel, (done.get(doneLabel) ?? 0) + 1);
    } else {
      const label = CONFIRM_LABELS[w.state] ?? '확인';
      confirm.set(label, (confirm.get(label) ?? 0) + 1);
    }
  }
  const parts = (m: Map<string, number>): string => [...m].map(([label, n]) => `${label} ${n}건`).join(', ');
  const lines: string[] = [];
  if (confirm.size > 0) {
    lines.push(`확인할 일이 생겼습니다(${parts(confirm)}).`);
  }
  if (done.size > 0) {
    lines.push(`작업이 끝났습니다(${parts(done)}).`);
  }
  return { title: TITLES[platform], body: lines.join(' ') };
}

/** 알림을 눌렀을 때 앱이 열 화면 */
export function pushData(platform: PlatformId): PushData {
  return platform === 'dev' ? { screen: 'confirm' } : { screen: 'activity', platform };
}

export class PushWatcher {
  readonly #store: DeviceStore;
  readonly #sources: readonly WaitingSource[];
  readonly #sender: PushSender;
  /** 제품마다 기억한 목록. 없으면 아직 한 번도 읽지 못했다(첫 읽기는 알리지 않는다) */
  readonly #known = new Map<PlatformId, Set<string>>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;

  constructor(store: DeviceStore, sources: readonly WaitingSource[], sender: PushSender) {
    this.#store = store;
    this.#sources = sources;
    this.#sender = sender;
  }

  /** 한 번 본다. 보낸 알림 수를 돌려준다(시험). 던지지 않는다. */
  async tick(): Promise<number> {
    const targets = this.#store.list().filter((d) => d.status === 'active' && d.pushToken !== null);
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
      const { title, body } = pushText(source.platform, fresh);
      const data = pushData(source.platform);
      for (const d of targets) {
        messages.push({ to: d.pushToken!, title, body, data: { ...data } });
      }
    }
    if (messages.length === 0) {
      return 0;
    }
    try {
      const result = await this.#sender.send(messages);
      for (const token of new Set(result.gone)) {
        for (const d of this.#store.list().filter((x) => x.pushToken === token)) {
          this.#store.setPushToken(d.id, null);
          log.info(`푸시 토큰이 더는 없는 기기라 지웠습니다: ${d.id}`);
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
      log.warn(`${source.platform} 알림 거리를 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
    if (items === null) {
      return [];
    }
    const known = this.#known.get(source.platform);
    this.#known.set(source.platform, new Set(items.map(keyOf)));
    return known === undefined ? [] : items.filter((w) => !known.has(keyOf(w)));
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
