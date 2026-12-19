import { AuthError } from '../errors.ts';
import type { Device, DeviceStore } from './store.ts';
import {
  CLOCK_SKEW_MS,
  HEADER_DEVICE,
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIME,
  isNonceText,
  publicKeyOf,
  signatureMatches,
  signedText,
} from './signature.ts';

/**
 * nonce 를 기억하는 시간: 시각 허용 폭의 두 배에 1밀리초를 더한다. 허용 폭 끝(정확히 60초 차이)에서 받은 요청을
 * 두 배 폭 끝에서 다시 보내도 잡히게(시각 검사는 차이가 폭과 같으면 통과시킨다).
 */
export const NONCE_TTL_MS = CLOCK_SKEW_MS * 2 + 1;
/** 기기 하나가 기억하는 nonce 상한. 넘으면 새 요청을 거부한다(메모리를 지키려고). */
export const NONCE_MAX_PER_DEVICE = 5000;

export interface SignedRequest {
  readonly method: string;
  /** 받은 그대로의 경로와 쿼리 */
  readonly pathWithQuery: string;
  readonly headers: Headers;
  readonly body: Uint8Array;
}

/** 기기 서명 확인. 시각, nonce 재사용, 서명을 본다. */
export class DeviceAuth {
  readonly #store: DeviceStore;
  readonly #now: () => number;
  readonly #nonces = new Map<string, Map<string, number>>();

  constructor(store: DeviceStore, now: () => number = Date.now) {
    this.#store = store;
    this.#now = now;
  }

  /**
   * 맞으면 기기를 돌려주고 아니면 {@link AuthError} 를 던진다. `allowPending` 이 아니면 승인한 기기만 받는다.
   * nonce 는 서명이 맞은 뒤에만 기억한다(남이 아무 nonce 나 보내 기기의 nonce 자리를 채우지 못하게).
   */
  verify(req: SignedRequest, opts: { readonly allowPending?: boolean } = {}): Device {
    const id = req.headers.get(HEADER_DEVICE) ?? '';
    const time = req.headers.get(HEADER_TIME) ?? '';
    const nonce = req.headers.get(HEADER_NONCE) ?? '';
    const signature = req.headers.get(HEADER_SIGNATURE) ?? '';
    const device = this.#store.get(id);
    if (device === null) {
      throw new AuthError('unknown-device');
    }
    if (device.status !== 'active' && !opts.allowPending) {
      throw new AuthError('not-approved');
    }
    const now = this.#now();
    const sent = /^\d{1,16}$/.test(time) ? Number(time) : Number.NaN;
    if (!Number.isFinite(sent) || Math.abs(now - sent) > CLOCK_SKEW_MS) {
      throw new AuthError('clock');
    }
    if (!isNonceText(nonce)) {
      throw new AuthError('nonce-format');
    }
    const key = publicKeyOf(device.publicKey);
    if (key === null || !signatureMatches(key, signedText(req.method, req.pathWithQuery, time, nonce, req.body), signature)) {
      throw new AuthError('signature');
    }
    const seen = this.#seen(id, now);
    if (seen.has(nonce)) {
      throw new AuthError('replay');
    }
    if (seen.size >= NONCE_MAX_PER_DEVICE) {
      throw new AuthError('nonce-full');
    }
    seen.set(nonce, now + NONCE_TTL_MS);
    this.#store.touch(id, now);
    return device;
  }

  /** 지운 기기의 nonce 를 잊는다. */
  forget(id: string): void {
    this.#nonces.delete(id);
  }

  #seen(id: string, now: number): Map<string, number> {
    let seen = this.#nonces.get(id);
    if (seen === undefined) {
      seen = new Map();
      this.#nonces.set(id, seen);
    }
    for (const [n, until] of seen) {
      if (until <= now) {
        seen.delete(n);
      }
    }
    return seen;
  }
}
