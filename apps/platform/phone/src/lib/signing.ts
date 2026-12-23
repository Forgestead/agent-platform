/**
 * 허브 요청 서명. 허브의 `server/src/mobile/devices/signature.ts` 와 글자까지 같아야 한다
 * (설계: `docs/specs/2026-12-19-device-pairing.md` 「기기 열쇠와 서명」).
 * 비밀 열쇠는 꺼낼 수 없게(extractable: false) 만들어 브라우저 저장소에만 있다.
 */

export const SIGNATURE_SCHEME = 'FSH1';
export const HEADER_DEVICE = 'X-Hub-Device';
export const HEADER_TIME = 'X-Hub-Time';
export const HEADER_NONCE = 'X-Hub-Nonce';
export const HEADER_SIGNATURE = 'X-Hub-Signature';

type Bytes = Uint8Array<ArrayBuffer>;

/** 이 기기의 열쇠 */
export interface DeviceKey {
  readonly privateKey: CryptoKey;
  /** Ed25519 공개 키 32바이트의 base64url(43자) */
  readonly publicKey: string;
}

const utf8 = (text: string): Bytes => new TextEncoder().encode(text);

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Bytes {
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (ch) => ch.charCodeAt(0));
}

async function sha256(body: Bytes): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', body));
}

/** 새 열쇠. 이 브라우저가 Ed25519 를 모르면 던진다(iOS 17, Chrome 137 부터 된다). */
export async function newDeviceKey(): Promise<DeviceKey> {
  const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
  return { privateKey: pair.privateKey, publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
}

/** 서명할 글(허브와 같다). 경로는 보낼 그대로의 경로와 쿼리다. */
export async function signedText(method: string, pathWithQuery: string, time: string, nonce: string, body: Bytes): Promise<string> {
  const hash = Array.from(await sha256(body), (b) => b.toString(16).padStart(2, '0')).join('');
  return [SIGNATURE_SCHEME, method.toUpperCase(), pathWithQuery, time, nonce, hash].join('\n');
}

/** 요청 하나에 붙일 서명 머리글 */
export async function signHeaders(
  key: DeviceKey,
  deviceId: string,
  req: { readonly method: string; readonly pathWithQuery: string; readonly body: Bytes },
  now: number,
): Promise<Record<string, string>> {
  const time = String(Math.trunc(now));
  const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  const text = await signedText(req.method, req.pathWithQuery, time, nonce, req.body);
  const signature = await crypto.subtle.sign('Ed25519', key.privateKey, utf8(text));
  return {
    [HEADER_DEVICE]: deviceId,
    [HEADER_TIME]: time,
    [HEADER_NONCE]: nonce,
    [HEADER_SIGNATURE]: toBase64Url(new Uint8Array(signature)),
  };
}

/** 사람이 친 페어링 코드를 다듬는다(허브 `devices/pairing.ts` 의 `normalizeCode` 와 같다). */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

/** 확인 숫자(6자리). PC 화면과 같은 값이 보여야 한다. 코드는 다듬은 것을 넣는다. */
export async function verifyCodeOf(code: string, publicKey: string): Promise<string> {
  const digest = await sha256(utf8(`${code}\n${publicKey}`));
  return String(new DataView(digest.buffer as ArrayBuffer).getUint32(0) % 1_000_000).padStart(6, '0');
}
