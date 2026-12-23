import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { log } from '@forgestead/agent-core/log.ts';

import type { PushKind, PushPayload } from '../../api/mobile.ts';
import type { DeviceStore } from '../devices/store.ts';
import type { PushMessage, PushSender } from './web-push.ts';

/**
 * 확인, 작업 알림. 제품에서 사람의 확인을 기다리는 일이나 끝난 작업이 새로 생기면, 알림을 켠 승인 기기에 푸시를 보낸다.
 * dev 는 이슈 확인 대기(설계, 변경, 병합), 끝난 질의, 작업 공간의 확인 대기와 알림함의 끝, 실패, 오류, 안내, research 와 video 는 끝난 작업(그중 승인을
 * 기다리게 되는 것은 따로 센다)이다.
 *
 * - 제품마다 따로 기억한다. 허브가 켜진 뒤(또는 알림을 켠 기기가 생긴 뒤) 제품마다 처음 읽은 목록은 알리지 않는다
 *   (허브를 다시 띄울 때마다 같은 알림이 오지 않게).
 * - 같은 (id, 상태)가 다시 보이면 알리지 않는다. 상태가 바뀌면(설계 -> 변경) 새로 알린다.
 * - 알림 글에는 종류별 건수만 넣는다. 저장소 이름, 이슈와 작업 제목은 잠금 화면에 보이므로 넣지 않는다.
 */

/** 알릴 거리 하나(id 와 상태). 종류가 다른 것은 상태 이름이 다르다(id 가 겹쳐도 섞이지 않게) */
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
  dev: 'Dev Agent',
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
  WORKSPACE_WAIT: '작업 공간 실행',
  LAB_APPROVAL: '연구실 승인',
  LAB_ESCALATED: '연구실 판단',
  WAIT_REMIND: '오래 기다린 확인',
};

/** 끝난 작업 상태의 라벨 */
const DONE_LABELS: Readonly<Record<string, string>> = {
  DONE: '완료',
  FAILED: '실패',
  ASK_DONE: '질의 완료',
  ASK_FAILED: '질의 실패',
  ISSUE_DONE: '이슈 완료',
  ISSUE_FAILED: '이슈 실패',
  PR_OPENED: 'PR 올림',
  WORKSPACE_DONE: '작업 공간 답',
  WORKSPACE_FAILED: '작업 공간 실패',
  LAB_DONE: '연구실 작업 완료',
  LAB_FAILED: '연구실 작업 실패',
};

/** 오류와 안내의 라벨. 확인이나 끝난 작업이 아니라 알아 두면 되는 것이다 */
const NOTE_LABELS: Readonly<Record<string, string>> = {
  SYSTEM_ERROR: '플랫폼 오류',
  USAGE_LIMIT: 'Claude 사용량 한도',
  SETTING_CHANGED: '설정 변경',
  ISSUE_NOTE: '이슈 안내',
  ROUTINE_FAILED: '루틴 접수 실패',
};

export const pushKindOf = (state: string): PushKind => (state in DONE_LABELS ? 'done' : state in NOTE_LABELS ? 'note' : 'confirm');

const keyOf = (w: WaitingItem): string => `${w.id}:${w.state}`;

/** 새로 생긴 알릴 거리들에 대한 알림 글. 종류별 건수만 적는다(확인할 것을 먼저). */
export function pushText(platform: PlatformId, fresh: readonly WaitingItem[]): { title: string; body: string } {
  const counts: Readonly<Record<PushKind, Map<string, number>>> = { confirm: new Map(), done: new Map(), note: new Map() };
  for (const w of fresh) {
    const m = counts[pushKindOf(w.state)];
    const label = CONFIRM_LABELS[w.state] ?? DONE_LABELS[w.state] ?? NOTE_LABELS[w.state] ?? '확인';
    m.set(label, (m.get(label) ?? 0) + 1);
  }
  const line = (kind: PushKind, head: string): string[] =>
    counts[kind].size === 0 ? [] : [`${head}(${[...counts[kind]].map(([label, n]) => `${label} ${n}건`).join(', ')}).`];
  const lines = [...line('confirm', '확인할 일이 생겼습니다'), ...line('done', '작업이 끝났습니다'), ...line('note', '알림이 있습니다')];
  return { title: TITLES[platform], body: lines.join(' ') };
}

/** 알림 한 통. 확인할 일이면 홈의 「확인할 일」을, 끝난 작업이면 그 플랫폼 화면을, 오류와 안내면 개발의 알림 목록을 연다. */
export function pushPayload(platform: PlatformId, fresh: readonly WaitingItem[]): PushPayload {
  const kinds = new Set(fresh.map((w) => pushKindOf(w.state)));
  const kind: PushKind = kinds.has('confirm') ? 'confirm' : kinds.has('note') ? 'note' : 'done';
  const url = kind === 'confirm' ? '/#/' : kind === 'note' && platform === 'dev' ? '/#/dev/notices' : `/#/${platform}`;
  return { ...pushText(platform, fresh), url, tag: `${platform}-${kind}` };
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
        const wanted = fresh.filter((w) => !d.pushMuted.includes(pushKindOf(w.state)));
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
          log.info(`더는 없는 알림 구독이라 지웠습니다: ${d.id}`);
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
