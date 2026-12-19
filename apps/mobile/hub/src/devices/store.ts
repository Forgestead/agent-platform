import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { log } from '@forgestead/agent-core/log.ts';
import { writeFileAtomic } from '@forgestead/agent-core/platform/peer-file.ts';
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
  /** 푸시 알림을 받을 Expo 푸시 토큰. 폰에서 알림을 켰을 때만 있다 */
  readonly pushToken: string | null;
}

export const DEVICES_FILE = 'devices.json';

interface FileShape {
  readonly version: 1;
  readonly devices: readonly Device[];
}

/**
 * 기기 목록(`<dir>/devices.json`). 메모리의 표가 원본이고, 바뀔 때마다 파일로 쓴다(쓰기는 차례로).
 * 폴더는 0700, 파일은 0600 이다. 파일을 읽지 못하면 빈 목록으로 시작하고 경고한다(덮어쓰기 전에 사람이 볼 수 있게
 * 깨진 파일은 그대로 둔다 — 다음 쓰기가 덮는다).
 */
export class DeviceStore {
  readonly #file: string | null;
  readonly #devices = new Map<string, Device>();
  #writing: Promise<void> = Promise.resolve();

  /** `dir` 이 null 이면 메모리에만 둔다(시험). */
  constructor(dir: string | null) {
    this.#file = dir === null ? null : join(dir, DEVICES_FILE);
    if (dir !== null) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      this.#load();
    }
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

  /** 푸시 토큰을 바꾼다(null 이면 지운다). 기기가 없으면 false. */
  setPushToken(id: string, token: string | null): boolean {
    const d = this.#devices.get(id);
    if (d === undefined) {
      return false;
    }
    if (d.pushToken !== token) {
      this.#devices.set(id, { ...d, pushToken: token });
      this.#save();
    }
    return true;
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
    return this.#writing;
  }

  #load(): void {
    const file = this.#file!;
    if (!existsSync(file)) {
      return;
    }
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<FileShape>;
      for (const d of Array.isArray(data.devices) ? data.devices : []) {
        if (validDevice(d)) {
          // 푸시 토큰 칸은 0.2.0 에서 더했다. 앞 판의 파일에는 없다
          this.#devices.set(d.id, { ...d, pushToken: isPushToken(d.pushToken) ? d.pushToken : null });
        }
      }
    } catch (e) {
      log.warn(`기기 목록 파일을 읽지 못해 빈 목록으로 시작합니다(${file}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  #save(): void {
    const file = this.#file;
    if (file === null) {
      return;
    }
    const text = `${JSON.stringify({ version: 1, devices: this.list() } satisfies FileShape, null, 2)}\n`;
    this.#writing = this.#writing
      .then(async () => {
        await writeFileAtomic(file, text);
        chmodSync(file, 0o600);
      })
      .catch((e: unknown) => log.error(`기기 목록을 쓰지 못했습니다(${file}): ${e instanceof Error ? e.message : String(e)}`));
  }
}

/** Expo 푸시 토큰 꼴(`ExponentPushToken[…]`, `ExpoPushToken[…]`) */
export function isPushToken(raw: unknown): raw is string {
  return typeof raw === 'string' && /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/.test(raw);
}

function validDevice(raw: unknown): raw is Omit<Device, 'pushToken'> & { readonly pushToken?: unknown } {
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
