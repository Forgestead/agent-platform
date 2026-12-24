import { log } from '@forgestead/agent-core/log.ts';
import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';

import type { PushPayload } from '../../api/mobile.ts';
import type { PushSubscription } from '../devices/store.ts';
import { JsonFile } from '../json-file.ts';

/**
 * 웹 푸시(RFC 8030, 8291, 8292). 폰의 브라우저가 준 구독 주소(Apple, Google 등의 푸시 서비스)로 바로 보낸다.
 * 내용은 구독의 열쇠로 암호화하므로 푸시 서비스는 읽지 못한다. 보내는 쪽 증명(VAPID)의 열쇠는 허브가 만들어
 * `vapid.json`(0600)에 둔다. 이 열쇠를 잃으면 폰에서 알림을 다시 켜야 한다.
 */
export const VAPID_FILE = 'vapid.json';
/** 푸시 서비스에 알리는 연락처. Apple 은 localhost 가 아닌 주소를 요구한다. 사용자의 정보를 넣지 않는다 */
const VAPID_SUBJECT = 'mailto:noreply@example.com';
/** 폰이 꺼져 있으면 이 시간까지 푸시 서비스가 들고 있는다(초) */
const TTL_SEC = 12 * 60 * 60;
const SEND_TIMEOUT_MS = 15_000;

export interface PushMessage {
  readonly to: PushSubscription;
  readonly payload: PushPayload;
}

export interface PushResult {
  readonly sent: number;
  /** 푸시 서비스가 「더는 없는 구독」이라고 답한 주소(지운다) */
  readonly gone: readonly string[];
  /** 보내지 못한 주소와 이유 */
  readonly failed: ReadonlyMap<string, string>;
}

export type PushFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface PushSender {
  /** 폰이 구독할 때 쓰는 공개 키 */
  readonly publicKey: string;
  send(messages: readonly PushMessage[]): Promise<PushResult>;
}

interface VapidKeys {
  readonly publicKey: string;
  readonly privateKey: string;
}

export function loadVapidKeys(dir: string | null): VapidKeys {
  const file = new JsonFile(dir, VAPID_FILE);
  const saved = file.read() as Partial<VapidKeys> | null;
  if (typeof saved?.publicKey === 'string' && typeof saved.privateKey === 'string') {
    return { publicKey: saved.publicKey, privateKey: saved.privateKey };
  }
  const keys = generateVAPIDKeys();
  file.write(keys);
  return keys;
}

export class WebPushSender implements PushSender {
  readonly #keys: VapidKeys;
  readonly #fetch: PushFetch;

  constructor(keys: VapidKeys, fetchImpl: PushFetch = (url, init) => fetch(url, init)) {
    this.#keys = keys;
    this.#fetch = fetchImpl;
  }

  get publicKey(): string {
    return this.#keys.publicKey;
  }

  /** 하나씩 보낸다. 하나가 실패해도 나머지는 보낸다. */
  async send(messages: readonly PushMessage[]): Promise<PushResult> {
    let sent = 0;
    const gone: string[] = [];
    const failed = new Map<string, string>();
    for (const m of messages) {
      const host = new URL(m.to.endpoint).hostname;
      try {
        const { status, reason } = await this.#post(m);
        if (status >= 200 && status < 300) {
          sent++;
        } else if (status === 404 || status === 410) {
          gone.push(m.to.endpoint);
        } else {
          const why = `푸시 서비스(${host})가 요청을 거절했습니다(${[status, reason].filter(Boolean).join(' ')}).`;
          failed.set(m.to.endpoint, why);
          log.warn(why);
        }
      } catch (e) {
        const why = `푸시 서비스(${host})에 연결할 수 없습니다: ${e instanceof Error ? e.message : String(e)}`;
        failed.set(m.to.endpoint, why);
        log.warn(why);
      }
    }
    return { sent, gone, failed };
  }

  async #post(m: PushMessage): Promise<{ status: number; reason: string }> {
    const req = generateRequestDetails(m.to, JSON.stringify(m.payload), {
      vapidDetails: { subject: VAPID_SUBJECT, ...this.#keys },
      TTL: TTL_SEC,
      urgency: 'high',
    });
    // 본문 길이는 fetch 가 센다
    const headers = Object.fromEntries(
      Object.entries(req.headers)
        .filter(([k]) => k.toLowerCase() !== 'content-length')
        .map(([k, v]) => [k, String(v)]),
    );
    const res = await withDeadline(SEND_TIMEOUT_MS, (signal) =>
      this.#fetch(req.endpoint, { method: 'POST', headers, body: new Uint8Array(req.body ?? []), redirect: 'error', signal }),
    );
    if (res.ok) {
      await res.body?.cancel();
      return { status: res.status, reason: '' };
    }
    return { status: res.status, reason: reasonOf(await res.text().catch(() => '')) };
  }
}

/** 거절한 이유. Apple 은 `{"reason":"BadJwtToken"}` 으로 준다. 그 밖의 본문은 옮기지 않는다. */
function reasonOf(body: string): string {
  return /"reason"\s*:\s*"([A-Za-z]{1,60})"/.exec(body)?.[1] ?? '';
}
