import { useSyncExternalStore } from 'react';

/** 화면 주소는 `#/dev/session/12` 꼴이다. 허브는 `/` 하나만 내주고, 알림도 이 꼴의 주소를 담는다. */
export function parseRoute(hash: string): readonly string[] {
  return hash.startsWith('#/')
    ? hash
        .slice(2)
        .split('/')
        .filter((s) => s !== '')
        .map(decode)
    : [];
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** QR 로 연 주소(`#pair=코드`)의 코드 */
export function pairCodeOf(hash: string): string {
  return /^#pair=([0-9A-Za-z-]{1,20})$/.exec(hash)?.[1] ?? '';
}

export const href = (...parts: readonly (string | number)[]): string => `#/${parts.map((p) => encodeURIComponent(String(p))).join('/')}`;

export function go(hash: string): void {
  window.location.hash = hash;
}

function subscribe(changed: () => void): () => void {
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
}

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash);
}

/** 주소의 수 조각. 수가 아니면 null */
export function idOf(part: string | undefined): number | null {
  return part !== undefined && /^\d{1,15}$/.test(part) ? Number(part) : null;
}
