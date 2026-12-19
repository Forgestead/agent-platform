import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';

/**
 * Expo 푸시 서비스로 알림을 보낸다(https://docs.expo.dev/push-notifications/sending-notifications/).
 * Expo 가 APNs, FCM 으로 넘긴다. 알림 글은 Expo 와 Apple, Google 을 지나므로 저장소 이름이나 이슈 제목을 넣지 않는다
 * (`watcher.ts` 가 글을 만든다).
 */

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** 한 번에 보내는 상한(Expo 문서: 요청 하나에 100개) */
export const EXPO_PUSH_BATCH = 100;
const SEND_TIMEOUT_MS = 15_000;

export interface PushMessage {
  readonly to: string;
  readonly title: string;
  readonly body: string;
  /** 앱이 알림을 눌렀을 때 읽는다 */
  readonly data: Readonly<Record<string, string>>;
}

export interface PushResult {
  /** 받은 표가 `ok` 인 수 */
  readonly sent: number;
  /** Expo 가 「더는 없는 기기」라고 답한 토큰(지운다) */
  readonly gone: readonly string[];
}

export type PushFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface PushSender {
  send(messages: readonly PushMessage[]): Promise<PushResult>;
}

interface Ticket {
  readonly status?: unknown;
  readonly details?: { readonly error?: unknown };
}

export class ExpoPushSender implements PushSender {
  readonly #fetch: PushFetch;

  constructor(fetchImpl: PushFetch = (url, init) => fetch(url, init)) {
    this.#fetch = fetchImpl;
  }

  async send(messages: readonly PushMessage[]): Promise<PushResult> {
    let sent = 0;
    const gone: string[] = [];
    for (let i = 0; i < messages.length; i += EXPO_PUSH_BATCH) {
      const batch = messages.slice(i, i + EXPO_PUSH_BATCH);
      const tickets = await this.#post(batch);
      batch.forEach((m, k) => {
        const t = tickets[k];
        if (t?.status === 'ok') {
          sent++;
        } else if (t?.details?.error === 'DeviceNotRegistered') {
          gone.push(m.to);
        }
      });
    }
    return { sent, gone };
  }

  async #post(batch: readonly PushMessage[]): Promise<readonly Ticket[]> {
    const body = JSON.stringify(
      batch.map((m) => ({ ...m, sound: 'default', priority: 'high', channelId: PUSH_CHANNEL_ID })),
    );
    const res = await withDeadline(SEND_TIMEOUT_MS, (signal) =>
      this.#fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body,
        signal,
      }),
    );
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Expo 푸시 서비스가 ${res.status} 로 답했습니다.`);
    }
    const data = (JSON.parse(text) as { data?: unknown }).data;
    return Array.isArray(data) ? (data as Ticket[]) : [];
  }
}

/** 앱이 만드는 Android 알림 채널(앱 `src/lib/push.ts` 와 같은 이름) */
export const PUSH_CHANNEL_ID = 'confirm';
