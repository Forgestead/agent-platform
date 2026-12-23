import { createHash, createPublicKey, type KeyObject, timingSafeEqual, verify } from 'node:crypto';

/**
 * 기기 요청 서명(설계: `docs/specs/2026-12-19-device-pairing.md` 「기기 열쇠와 서명」).
 * 기기는 Ed25519 공개 키만 허브에 맡기고, 요청마다 아래 글에 서명한다.
 */

export const SIGNATURE_SCHEME = 'FSH1';
export const HEADER_DEVICE = 'x-hub-device';
export const HEADER_TIME = 'x-hub-time';
export const HEADER_NONCE = 'x-hub-nonce';
export const HEADER_SIGNATURE = 'x-hub-signature';

/** 받아 줄 시각 차이(밀리초) */
export const CLOCK_SKEW_MS = 60_000;

const B64URL = /^[A-Za-z0-9_-]+$/;

/** Ed25519 공개 키(32바이트)의 base64url(43자). */
export function isPublicKeyText(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length === 43 && B64URL.test(raw) && Buffer.from(raw, 'base64url').length === 32;
}

/** nonce: 16바이트의 base64url(22자). */
export function isNonceText(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length === 22 && B64URL.test(raw);
}

/** 공개 키 글을 열쇠로 바꾼다. 잘못된 글이면 null. */
export function publicKeyOf(text: string): KeyObject | null {
  if (!isPublicKeyText(text)) {
    return null;
  }
  try {
    return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: text }, format: 'jwk' });
  } catch {
    return null;
  }
}

export function sha256Hex(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

/** 서명할 글. 경로는 받은 그대로(쿼리 포함)다. */
export function signedText(method: string, pathWithQuery: string, time: string, nonce: string, body: Uint8Array): string {
  return [SIGNATURE_SCHEME, method.toUpperCase(), pathWithQuery, time, nonce, sha256Hex(body)].join('\n');
}

/** 서명이 맞는가. 꼴이 틀리면 false(던지지 않는다). */
export function signatureMatches(key: KeyObject, text: string, signature: string): boolean {
  if (!B64URL.test(signature)) {
    return false;
  }
  const sig = Buffer.from(signature, 'base64url');
  if (sig.length !== 64) {
    return false;
  }
  try {
    return verify(null, Buffer.from(text, 'utf8'), key, sig);
  } catch {
    return false;
  }
}

/**
 * 확인 숫자(6자리): `SHA-256(code + "\n" + publicKey)` 의 앞 4바이트를 1000000 으로 나눈 나머지.
 * 폰과 PC 화면이 같은 값을 보여 주는지 사람이 비교한다.
 */
export function verifyCodeOf(code: string, publicKey: string): string {
  const digest = createHash('sha256').update(`${code}\n${publicKey}`, 'utf8').digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}

/** 같은 길이로 만든 해시끼리 시간 상수 비교. */
export function sameSecret(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}
