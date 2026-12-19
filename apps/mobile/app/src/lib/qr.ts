import { cleartextAllowed } from './hub-address';

/** PC 관리 화면의 QR 에 담긴 값(허브 `src/api/hub.ts` 의 `PairingQr`) */
export interface PairingTarget {
  /** 허브 주소(끝의 / 없음) */
  readonly hub: string;
  readonly code: string;
}

export type QrResult = { readonly ok: true; readonly target: PairingTarget } | { readonly ok: false; readonly reason: string };

const CODE = /^[A-Za-z0-9_-]{43}$/;

/** QR 글을 읽는다. 허브 주소는 http(s) 의 호스트와 포트만 받는다(경로, 계정 정보 없음). */
export function parsePairingQr(text: string): QrResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'Forgestead 허브의 QR 이 아닙니다.' };
  }
  if (typeof data !== 'object' || data === null) {
    return { ok: false, reason: 'Forgestead 허브의 QR 이 아닙니다.' };
  }
  const { v, hub, code } = data as Record<string, unknown>;
  if (v !== 1) {
    return { ok: false, reason: '이 앱이 모르는 QR 판입니다. 앱을 올려 주세요.' };
  }
  if (hub === null) {
    return { ok: false, reason: '허브의 밖 리스너가 꺼져 있습니다. PC 의 MOBILE_HUB_LISTEN 을 정하세요.' };
  }
  if (typeof code !== 'string' || !CODE.test(code)) {
    return { ok: false, reason: 'QR 의 페어링 코드가 잘못되었습니다.' };
  }
  const base = hubBase(hub);
  if (base === null) {
    return { ok: false, reason: 'QR 의 허브 주소가 잘못되었습니다.' };
  }
  const url = /^(https?):\/\/(\[[^\]]+\]|[^:/]+)/.exec(base)!;
  if (url[1] === 'http' && !cleartextAllowed(url[2]!)) {
    return {
      ok: false,
      reason: '암호화하지 않은(http) 허브 주소는 Tailscale, 사설망 주소만 받습니다. 허브를 Tailscale 주소에 붙이거나 TLS 인증서를 정하세요.',
    };
  }
  return { ok: true, target: { hub: base, code } };
}

/** `http(s)://호스트:포트` 꼴만 받는다. */
export function hubBase(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const m = /^(https?):\/\/(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]+)(?::(\d{1,5}))?\/?$/.exec(raw);
  if (m === null) {
    return null;
  }
  const port = m[3] === undefined ? '' : `:${Number(m[3])}`;
  if (m[3] !== undefined && (Number(m[3]) < 1 || Number(m[3]) > 65535)) {
    return null;
  }
  return `${m[1]}://${m[2]}${port}`;
}
