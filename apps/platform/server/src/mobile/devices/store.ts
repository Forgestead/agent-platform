import type { LastPush, PushKind } from '../../api/mobile.ts';
import { JsonFile } from '../json-file.ts';
import { isPublicKeyText } from './signature.ts';

/** 기기 상태: 페어링 코드를 썼지만 PC 에서 아직 승인하지 않음(`pending`), 승인됨(`active`). */
export type DeviceStatus = 'pending' | 'active';

export const DEVICE_OS = ['ios', 'android', 'other'] as const;
export type DeviceOs = (typeof DEVICE_OS)[number];

/** 저장하는 기기 하나. 비밀은 없다(공개 키만). */
export interface Device {
  readonly id: string;
  readonly name: string;
  readonly os: DeviceOs;
  readonly publicKey: string;
  readonly status: DeviceStatus;
  /** 사람이 폰과 비교하는 6자리 */
  readonly verifyCode: string;
  readonly createdAt: number;
  readonly approvedAt: number | null;
  readonly lastSeenAt: number | null;
  /** 웹 푸시 구독. 폰에서 알림을 켰을 때만 있다 */
  readonly push: PushSubscription | null;
  /** 이 기기로 마지막에 보낸 푸시의 결과. 보낸 적이 없으면 null */
  readonly lastPush: LastPush | null;
  /** 폰에서 끈 알림 종류 */
  readonly pushMuted: readonly PushKind[];
  /** 본인 확인용 패스키(공개 키). 폰에서 등록했을 때만 있다 */
  readonly passkey: Passkey | null;
}

/** 브라우저가 준 웹 푸시 구독 */
export interface PushSubscription {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}

/** 패스키의 공개 정보 */
export interface Passkey {
  readonly id: string;
  /** COSE 공개 키의 base64url */
  readonly publicKey: string;
  readonly counter: number;
  readonly transports: readonly string[];
  /** 등록할 때의 웹앱 이름(호스트). 주소가 바뀌면 이 패스키는 쓸 수 없다 */
  readonly rpId: string;
}

export const DEVICES_FILE = 'devices.json';

interface FileShape {
  readonly version: 1;
  readonly devices: readonly Device[];
}

/**
 * 기기 목록(`<dir>/devices.json`). 메모리의 표가 원본이고, 바뀔 때마다 파일로 쓴다(쓰기는 차례로).
 * 폴더는 0700, 파일은 0600 이다. 파일을 읽지 못하면 빈 목록으로 시작하고 경고한다(덮어쓰기 전에 사람이 볼 수 있게
 * 깨진 파일은 그대로 둔다. 다음 쓰기가 덮는다).
 */
export class DeviceStore {
  readonly #file: JsonFile;
  readonly #devices = new Map<string, Device>();

  /** `dir` 이 null 이면 메모리에만 둔다(시험). */
  constructor(dir: string | null) {
    this.#file = new JsonFile(dir, DEVICES_FILE);
    this.#load();
  }

  list(): Device[] {
    return [...this.#devices.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  get(id: string): Device | null {
    return this.#devices.get(id) ?? null;
  }

  put(device: Device): void {
    this.#devices.set(device.id, device);
    this.#save();
  }

  remove(id: string): boolean {
    const had = this.#devices.delete(id);
    if (had) {
      this.#save();
    }
    return had;
  }

  /** 푸시 구독을 바꾼다(null 이면 지운다). 기기가 없으면 false. */
  setPush(id: string, push: PushSubscription | null): boolean {
    return this.#patch(id, { push });
  }

  setLastPush(id: string, lastPush: LastPush): boolean {
    return this.#patch(id, { lastPush });
  }

  setPushMuted(id: string, pushMuted: readonly PushKind[]): boolean {
    return this.#patch(id, { pushMuted });
  }

  setPasskey(id: string, passkey: Passkey | null): boolean {
    return this.#patch(id, { passkey });
  }

  /** 마지막 요청 시각. 1분보다 잦게는 파일에 쓰지 않는다. */
  touch(id: string, now: number): void {
    const d = this.#devices.get(id);
    if (d === undefined) {
      return;
    }
    const persist = d.lastSeenAt === null || now - d.lastSeenAt >= 60_000;
    this.#devices.set(id, { ...d, lastSeenAt: now });
    if (persist) {
      this.#save();
    }
  }

  /** 밀린 쓰기가 끝날 때까지 기다린다(끄기, 시험). */
  flush(): Promise<void> {
    return this.#file.flush();
  }

  #patch(id: string, patch: Partial<Pick<Device, 'push' | 'lastPush' | 'pushMuted' | 'passkey'>>): boolean {
    const d = this.#devices.get(id);
    if (d === undefined) {
      return false;
    }
    this.#devices.set(id, { ...d, ...patch });
    this.#save();
    return true;
  }

  #load(): void {
    const data = this.#file.read() as Partial<FileShape> | null;
    for (const d of Array.isArray(data?.devices) ? data.devices : []) {
      if (validDevice(d)) {
        const { pushToken: _expo, ...rest } = d;
        // 0.4.0 전 파일의 Expo 토큰(pushToken)은 버린다. 구독과 패스키는 그 판부터 있다
        this.#devices.set(d.id, {
          ...rest,
          push: subscriptionOf(d.push),
          lastPush: lastPushOf(d.lastPush),
          pushMuted: mutedOf(d.pushMuted) ?? [],
          passkey: passkeyOf(d.passkey),
        });
      }
    }
  }

  #save(): void {
    this.#file.write({ version: 1, devices: this.list() } satisfies FileShape);
  }
}

/** 구독을 받는 브라우저 푸시 서비스. 허브가 아무 주소로나 요청을 보내게 하지 못하도록 여기 적힌 곳만 받는다. */
const PUSH_HOSTS = [
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** 받을 수 있는 구독이면 쓰는 칸만 골라 돌려주고, 아니면 null. */
export function subscriptionOf(raw: unknown): PushSubscription | null {
  const r = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null | undefined;
  const { endpoint, keys } = r ?? {};
  if (typeof endpoint !== 'string' || endpoint.length > 2048 || typeof keys?.p256dh !== 'string' || typeof keys.auth !== 'string') {
    return null;
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || !PUSH_HOSTS.some((h) => h.test(url.hostname))) {
    return null;
  }
  const size = (text: string): number => (B64URL.test(text) ? Buffer.from(text, 'base64url').length : 0);
  if (size(keys.p256dh) !== 65 || size(keys.auth) !== 16) {
    return null;
  }
  return { endpoint: url.href, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

const PUSH_KINDS: readonly PushKind[] = ['confirm', 'done', 'note'];

/** 알림 종류의 목록이면 겹치지 않게 골라 돌려주고, 모르는 것이 있으면 null */
export function mutedOf(raw: unknown): readonly PushKind[] | null {
  return Array.isArray(raw) && raw.every((k) => PUSH_KINDS.includes(k as PushKind)) ? PUSH_KINDS.filter((k) => raw.includes(k)) : null;
}

function lastPushOf(raw: unknown): LastPush | null {
  const r = raw as Partial<LastPush> | null | undefined;
  return typeof r?.at === 'number' ? { at: r.at, error: typeof r.error === 'string' ? r.error : null } : null;
}

function passkeyOf(raw: unknown): Passkey | null {
  const r = raw as Partial<Passkey> | null | undefined;
  return typeof r?.id === 'string' &&
    typeof r.publicKey === 'string' &&
    typeof r.counter === 'number' &&
    typeof r.rpId === 'string' &&
    Array.isArray(r.transports)
    ? { id: r.id, publicKey: r.publicKey, counter: r.counter, rpId: r.rpId, transports: r.transports.filter((t) => typeof t === 'string') }
    : null;
}

function validDevice(raw: unknown): raw is Omit<Device, 'push' | 'lastPush' | 'pushMuted' | 'passkey'> & {
  readonly push?: unknown;
  readonly lastPush?: unknown;
  readonly pushMuted?: unknown;
  readonly passkey?: unknown;
  readonly pushToken?: unknown;
} {
  if (typeof raw !== 'object' || raw === null) {
    return false;
  }
  const d = raw as Record<string, unknown>;
  return (
    typeof d.id === 'string' &&
    typeof d.name === 'string' &&
    DEVICE_OS.includes(d.os as DeviceOs) &&
    isPublicKeyText(d.publicKey) &&
    (d.status === 'pending' || d.status === 'active') &&
    typeof d.verifyCode === 'string' &&
    typeof d.createdAt === 'number' &&
    (d.approvedAt === null || typeof d.approvedAt === 'number') &&
    (d.lastSeenAt === null || typeof d.lastSeenAt === 'number')
  );
}
