import { randomBytes, randomInt } from 'node:crypto';

import { log } from '@forgestead/agent-core/log.ts';

import { badInput, conflict, notFound } from '../errors.ts';
import { isPublicKeyText, sameSecret, verifyCodeOf } from './signature.ts';
import { type Device, DEVICE_OS, type DeviceOs, type DeviceStore } from './store.ts';

/** 페어링 코드가 살아 있는 시간 */
export const PAIRING_CODE_TTL_MS = 10 * 60_000;
/** 승인을 기다리는 기기가 남는 시간 */
export const PENDING_TTL_MS = 10 * 60_000;
/** 페어링 코드: 손으로 칠 수 있게 짧고, 헷갈리는 글자(0, 1, I, O)가 없다. 32글자 가운데 8자(40비트) */
export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 8;
/** 틀린 코드가 이만큼 오면 열린 코드를 모두 버린다(짧은 코드를 찍어 맞히지 못하게) */
export const MAX_WRONG_CODES = 10;
export const MAX_OPEN_CODES = 3;
export const MAX_PENDING = 3;
export const MAX_ACTIVE = 10;
export const DEVICE_NAME_MAX = 40;

export interface PairingCode {
  readonly code: string;
  readonly expiresAt: number;
}

export interface ClaimInput {
  readonly code: unknown;
  readonly name: unknown;
  readonly os: unknown;
  readonly publicKey: unknown;
}

export interface ClaimResult {
  readonly deviceId: string;
  readonly verifyCode: string;
}

type Clock = () => number;

/**
 * 페어링: PC 화면이 코드를 만들고(`start`), 폰이 코드로 대기 기기를 만들고(`claim`), PC 화면이 승인한다(`approve`).
 * 코드는 메모리에만 있고 한 번만 쓴다. 해제(`remove`)하면 듣는 쪽(열린 중계 끊기)에 알린다.
 */
export class PairingService {
  readonly #store: DeviceStore;
  readonly #now: Clock;
  #codes: PairingCode[] = [];
  #wrong = 0;
  readonly #removed = new Set<(id: string) => void>();

  constructor(store: DeviceStore, now: Clock = Date.now) {
    this.#store = store;
    this.#now = now;
  }

  start(): PairingCode {
    const now = this.#now();
    this.#codes = this.#codes.filter((c) => c.expiresAt > now);
    const code: PairingCode = { code: newCode(), expiresAt: now + PAIRING_CODE_TTL_MS };
    // 오래된 것부터 버린다(화면에 마지막으로 보인 코드가 늘 쓸 수 있게)
    this.#codes = [...this.#codes, code].slice(-MAX_OPEN_CODES);
    this.#wrong = 0;
    return code;
  }

  claim(input: ClaimInput): ClaimResult {
    const now = this.#now();
    this.sweep();
    const code = typeof input.code === 'string' ? normalizeCode(input.code) : '';
    const found = this.#codes.find((c) => sameSecret(c.code, code));
    if (found === undefined || found.expiresAt <= now) {
      this.#wrong++;
      if (this.#wrong >= MAX_WRONG_CODES && this.#codes.length > 0) {
        this.#codes = [];
        log.warn('틀린 페어링 코드가 많이 와서 열린 코드를 모두 버렸습니다.');
      }
      throw badInput('페어링 코드가 맞지 않거나 이미 썼거나 만료되었습니다. PC 화면에서 새 코드를 만드세요.');
    }
    const name = cleanName(input.name);
    const os = DEVICE_OS.includes(input.os as DeviceOs) ? (input.os as DeviceOs) : 'other';
    if (!isPublicKeyText(input.publicKey)) {
      throw badInput('공개 키는 Ed25519 32바이트의 base64url 이어야 합니다.');
    }
    const publicKey = input.publicKey;
    const devices = this.#store.list();
    if (devices.some((d) => d.publicKey === publicKey)) {
      throw conflict('이미 등록한 열쇠입니다.');
    }
    if (devices.filter((d) => d.status === 'pending').length >= MAX_PENDING) {
      throw conflict('승인을 기다리는 기기가 너무 많습니다. PC 화면에서 먼저 승인하거나 거부하세요.');
    }
    if (devices.filter((d) => d.status === 'active').length >= MAX_ACTIVE) {
      throw conflict(`기기는 ${MAX_ACTIVE}대까지 등록합니다. PC 화면에서 쓰지 않는 기기를 해제하세요.`);
    }
    // 코드는 검사를 모두 지난 뒤에 쓴다(잘못 보낸 이름 하나로 코드를 다시 만들지 않게)
    this.#codes = this.#codes.filter((c) => c !== found);
    const device: Device = {
      id: randomBytes(9).toString('base64url'),
      name,
      os,
      publicKey,
      status: 'pending',
      verifyCode: verifyCodeOf(found.code, publicKey),
      createdAt: now,
      approvedAt: null,
      lastSeenAt: null,
      push: null,
      pushMuted: [],
      passkey: null,
      lastPush: null,
    };
    this.#store.put(device);
    log.info(`기기가 페어링을 요청했습니다: ${device.id}(${device.os})`);
    return { deviceId: device.id, verifyCode: device.verifyCode };
  }

  approve(id: string): Device {
    this.sweep();
    const d = this.#store.get(id);
    if (d === null) {
      throw notFound('기기가 없습니다(대기 시간이 지났거나 이미 삭제했습니다).');
    }
    if (d.status === 'active') {
      return d;
    }
    // 대기 여러 대가 같은 때 코드를 썼으면 claim 의 검사를 함께 지났을 수 있다
    if (this.#store.list().filter((x) => x.status === 'active').length >= MAX_ACTIVE) {
      throw conflict(`기기는 ${MAX_ACTIVE}대까지 등록합니다. 쓰지 않는 기기를 먼저 해제하세요.`);
    }
    const approved: Device = { ...d, status: 'active', approvedAt: this.#now() };
    this.#store.put(approved);
    log.info(`기기를 승인했습니다: ${id}`);
    return approved;
  }

  /** 거부(대기) 또는 해제(승인). */
  remove(id: string): void {
    if (!this.#store.remove(id)) {
      throw notFound('기기가 없습니다.');
    }
    log.info(`기기를 삭제했습니다: ${id}`);
    for (const listener of this.#removed) {
      listener(id);
    }
  }

  onRemoved(listener: (id: string) => void): () => void {
    this.#removed.add(listener);
    return () => this.#removed.delete(listener);
  }

  /** 대기 시간이 지난 기기를 지운다. */
  sweep(): void {
    const limit = this.#now() - PENDING_TTL_MS;
    for (const d of this.#store.list()) {
      if (d.status === 'pending' && d.createdAt <= limit) {
        this.remove(d.id);
      }
    }
  }
}

function newCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]!).join('');
}

/** 사람이 친 코드를 다듬는다(소문자, 빈칸, `-`). 웹앱 `web/src/lib/signing.ts` 와 같아야 확인 숫자가 맞는다. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

function cleanName(raw: unknown): string {
  // 제어 문자를 빼고 앞뒤 공백을 지운다(화면과 로그에 그대로 나오므로)
  const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  if (text === '') {
    throw badInput('기기 이름을 입력해 주세요.');
  }
  if ([...text].length > DEVICE_NAME_MAX) {
    throw badInput(`기기 이름은 ${DEVICE_NAME_MAX}자까지입니다.`);
  }
  return text;
}
