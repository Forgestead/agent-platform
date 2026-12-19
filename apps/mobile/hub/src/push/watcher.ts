import { log } from '@forgestead/agent-core/log.ts';
import type { DeviceStore } from '../devices/store.ts';
import type { PushMessage, PushSender } from './expo-push.ts';

/**
 * 확인 대기 알림. 제품에서 사람의 확인을 기다리는 일이 새로 생기면, 알림을 켠 승인 기기에 푸시를 보낸다.
 * 지금은 dev 의 이슈 확인 대기(설계, 변경, 병합)만 본다.
 *
 * - 허브가 켜진 뒤 처음 본 대기는 알리지 않는다(허브를 다시 띄울 때마다 같은 알림이 오지 않게).
 * - 같은 세션이 같은 단계로 다시 보이면 알리지 않는다. 단계가 바뀌면(설계 -> 변경) 새로 알린다.
 * - 알림 글에는 단계별 건수만 넣는다. 저장소 이름, 이슈 제목은 Expo, Apple, Google 을 지나므로 넣지 않는다.
 */

/** 사람의 확인을 기다리는 일 하나 */
export interface WaitingItem {
  readonly platform: 'dev';
  readonly id: number;
  readonly state: string;
}

export interface WaitingSource {
  /** 지금 기다리는 일. 제품이 꺼졌거나 읽지 못하면 null(그때는 기억한 목록을 그대로 둔다). */
  waiting(): Promise<readonly WaitingItem[] | null>;
}

export const PUSH_INTERVAL_MS = 15_000;

const STATE_LABELS: Readonly<Record<string, string>> = {
  DESIGN_WAIT: '설계',
  REVIEW_WAIT: '변경',
  MERGE_WAIT: '병합',
};

const keyOf = (w: WaitingItem): string => `${w.platform}:${w.id}:${w.state}`;

/** 새로 생긴 대기들에 대한 알림 글. 단계별 건수만 적는다. */
export function pushText(fresh: readonly WaitingItem[]): { title: string; body: string } {
  const counts = new Map<string, number>();
  for (const w of fresh) {
    const label = STATE_LABELS[w.state] ?? '확인';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts = [...counts].map(([label, n]) => `${label} ${n}건`);
  return { title: 'Dev Agent 확인 대기', body: `확인할 일이 생겼습니다(${parts.join(', ')}).` };
}

export class PushWatcher {
  readonly #store: DeviceStore;
  readonly #source: WaitingSource;
  readonly #sender: PushSender;
  /** null 이면 아직 한 번도 읽지 못했다(첫 읽기는 알리지 않는다) */
  #known: Set<string> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;

  constructor(store: DeviceStore, source: WaitingSource, sender: PushSender) {
    this.#store = store;
    this.#source = source;
    this.#sender = sender;
  }

  /** 한 번 본다. 보낸 알림 수를 돌려준다(시험). 던지지 않는다. */
  async tick(): Promise<number> {
    const targets = this.#store.list().filter((d) => d.status === 'active' && d.pushToken !== null);
    if (targets.length === 0) {
      // 받을 기기가 없으면 제품을 묻지 않는다. 기기가 알림을 켠 뒤의 첫 읽기는 다시 기준이 된다
      this.#known = null;
      return 0;
    }
    let items: readonly WaitingItem[] | null;
    try {
      items = await this.#source.waiting();
    } catch (e) {
      log.warn(`확인 대기를 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      return 0;
    }
    if (items === null) {
      return 0;
    }
    const now = new Set(items.map(keyOf));
    const first = this.#known === null;
    const fresh = first ? [] : items.filter((w) => !this.#known!.has(keyOf(w)));
    this.#known = now;
    if (fresh.length === 0) {
      return 0;
    }
    const { title, body } = pushText(fresh);
    const messages: PushMessage[] = targets.map((d) => ({ to: d.pushToken!, title, body, data: { screen: 'confirm' } }));
    try {
      const result = await this.#sender.send(messages);
      for (const token of result.gone) {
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
