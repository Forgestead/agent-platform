import * as ed from '@noble/ed25519';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/**
 * 허브 요청 서명. 허브의 `hub/src/devices/signature.ts` 와 글자까지 같아야 한다
 * (설계: `docs/specs/2026-12-19-device-pairing.md` 「기기 열쇠와 서명」).
 * React Native 에는 안전한 getRandomValues 가 없으므로 무작위 바이트는 부르는 쪽이 넘긴다(expo-crypto).
 */

ed.hashes.sha512 = sha512;

export const SIGNATURE_SCHEME = 'FSH1';
export const HEADER_DEVICE = 'X-Hub-Device';
export const HEADER_TIME = 'X-Hub-Time';
export const HEADER_NONCE = 'X-Hub-Nonce';
export const HEADER_SIGNATURE = 'X-Hub-Signature';

export type RandomBytes = (n: number) => Uint8Array;

/** 이 기기의 열쇠. `secretKey` 는 폰 밖으로 내보내지 않는다. */
export interface DeviceKey {
  readonly secretKey: Uint8Array;
  /** Ed25519 공개 키 32바이트의 base64url(43자) */
  readonly publicKey: string;
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]!;
    if (i + 1 < bytes.length) {
      out += B64URL[(n >> 6) & 63]!;
    }
    if (i + 2 < bytes.length) {
      out += B64URL[n & 63]!;
    }
  }
  return out;
}

export function fromBase64Url(text: string): Uint8Array {
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of text) {
    const v = B64URL.indexOf(ch);
    if (v < 0) {
      throw new Error('base64url 이 아닙니다.');
    }
    value = (value << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

export function sha256Hex(body: Uint8Array): string {
  return bytesToHex(sha256(body));
}

/** 새 열쇠. 씨앗(32바이트)은 expo-crypto 의 무작위 바이트로 만든다. */
export function newDeviceKey(random: RandomBytes): DeviceKey {
  const secretKey = random(32);
  return { secretKey, publicKey: toBase64Url(ed.getPublicKey(secretKey)) };
}

export function deviceKeyOf(secretKey: Uint8Array): DeviceKey {
  return { secretKey, publicKey: toBase64Url(ed.getPublicKey(secretKey)) };
}

/** 서명할 글(허브와 같다). 경로는 보낼 그대로의 경로와 쿼리다. */
export function signedText(method: string, pathWithQuery: string, time: string, nonce: string, body: Uint8Array): string {
  return [SIGNATURE_SCHEME, method.toUpperCase(), pathWithQuery, time, nonce, sha256Hex(body)].join('\n');
}

/** 요청 하나에 붙일 서명 머리글 */
export function signHeaders(
  key: DeviceKey,
  deviceId: string,
  req: { readonly method: string; readonly pathWithQuery: string; readonly body: Uint8Array },
  now: number,
  random: RandomBytes,
): Record<string, string> {
  const time = String(Math.trunc(now));
  const nonce = toBase64Url(random(16));
  const signature = ed.sign(utf8(signedText(req.method, req.pathWithQuery, time, nonce, req.body)), key.secretKey);
  return {
    [HEADER_DEVICE]: deviceId,
    [HEADER_TIME]: time,
    [HEADER_NONCE]: nonce,
    [HEADER_SIGNATURE]: toBase64Url(signature),
  };
}

/** 확인 숫자(6자리). PC 화면과 같은 값이 보여야 한다. */
export function verifyCodeOf(code: string, publicKey: string): string {
  const d = sha256(utf8(`${code}\n${publicKey}`));
  const n = ((d[0]! << 24) >>> 0) + (d[1]! << 16) + (d[2]! << 8) + d[3]!;
  return String(n % 1_000_000).padStart(6, '0');
}
