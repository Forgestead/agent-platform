import type { OverviewView } from '@api/overview.ts';

/**
 * 플랫폼들의 상태 하나를 문서 전체가 함께 쓴다. 보이는 동안만 몇 초마다 읽는다.
 * 실시간 연결(SSE)을 쓰지 않는 까닭: 틀과 플랫폼의 주소가 하나라, 브라우저의 출처당 연결 상한(6개)을 플랫폼 화면의 것과 나눠 쓴다.
 * 마지막 값은 탭에 남겨 두어, 플랫폼을 옮겨 다닐 때 메뉴가 비었다가 채워지지 않는다.
 */
const EVERY_MS = 4_000;
// 모양을 바꾸면 이름을 올린다. 앞 버전이 탭에 남긴 값을 그리지 않게
const KEY = 'forgestead-overview-3';

export interface OverviewState {
  readonly view: OverviewView | null;
  /** 틀에 이어지지 않는다 */
  readonly offline: boolean;
}

const listeners = new Set<() => void>();
let state: OverviewState = { view: remembered(), offline: false };
let timer: ReturnType<typeof setTimeout> | undefined;
let reading: Promise<void> | null = null;

function set(next: OverviewState): void {
  state = next;
  listeners.forEach((fn) => fn());
}

async function read(): Promise<void> {
  try {
    const res = await fetch('/api/overview', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = await res.text();
    set({ view: JSON.parse(text) as OverviewView, offline: false });
    sessionStorage.setItem(KEY, text);
  } catch {
    set({ ...state, offline: true });
  }
}

/** 지금 다시 읽는다(켜기, 끄기를 누른 뒤). 이미 읽는 중이면 그것이 끝난 뒤 한 번 더 읽는다. */
export async function refresh(): Promise<void> {
  await reading;
  clearTimeout(timer);
  reading = read().finally(() => {
    reading = null;
  });
  await reading;
  clearTimeout(timer);
  if (listeners.size > 0 && !document.hidden) {
    timer = setTimeout(() => void refresh(), EVERY_MS);
  }
}

function onVisible(): void {
  if (document.hidden) {
    clearTimeout(timer);
  } else {
    void refresh();
  }
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', onVisible);
    void refresh();
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) {
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(timer);
    }
  };
}

export const snapshot = (): OverviewState => state;

function remembered(): OverviewView | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as OverviewView | null;
  } catch {
    return null;
  }
}
