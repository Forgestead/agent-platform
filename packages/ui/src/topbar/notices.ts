import { useSyncExternalStore } from 'react';

/**
 * 알림함(상단바의 종). 두 가지를 시간순으로 합쳐 보인다.
 *  ① 화면 알림: 잠깐 떴다 사라지는 토스트(저장, 실패 등). localStorage 에 최근 100건(다른 브라우저 탭과 함께 쓴다).
 *  ② 플랫폼 알림: 서버에 남은 것. 화면이 주기적으로 읽어 `setServer` 로 넘긴다.
 * 읽음과 비우기 시각도 브라우저가 기억한다(서버는 모른다). 저장소를 못 쓰면 이 화면의 메모리에만 남는다.
 * 저장소 키는 플랫폼마다 다르다. 통합 틀에서는 세 플랫폼이 한 출처라 같은 키를 쓰면 서로의 읽음을 덮는다.
 */

/** 화면 알림 한 건(저장 형식) */
export interface LocalNotice {
  /** 시각(밀리초) */
  readonly t: number;
  /** 글 */
  readonly m: string;
  /** 종류(ok, err, warn 등, 없으면 '') */
  readonly k: string;
  /** 알린 화면의 id(없으면 '') */
  readonly p: string;
}

export interface NoticeRecord {
  /** 이때까지 나온 것은 읽었다 */
  readonly seen: number;
  /** 이때까지 나온 것은 지웠다(플랫폼 알림은 서버에 남으니 이 시각으로 가린다) */
  readonly cleared: number;
  readonly items: readonly LocalNotice[];
}

/** 알림함 한 줄 */
export interface NoticeView {
  readonly t: number;
  readonly m: string;
  /** 본문. 없으면 null */
  readonly b: string | null;
  readonly k: string;
  /** 플랫폼 안의 경로. 없으면 null */
  readonly link: string | null;
  /** 어디서 온 알림인지. 없으면 '' */
  readonly src: string;
}

export const NOTICE_MAX = 100;
const MESSAGE_MAX = 500;
export const EMPTY_RECORD: NoticeRecord = { seen: 0, cleared: 0, items: [] };

/** 저장된 값의 모양인가 */
function isRecord(v: unknown): boolean {
  return v !== null && typeof v === 'object' && Array.isArray((v as { items?: unknown }).items);
}

/** 저장된 값을 읽는다(모양이 다르면 빈 값). */
export function parseRecord(v: unknown): NoticeRecord {
  if (!isRecord(v)) {
    return EMPTY_RECORD;
  }
  const d = v as { seen?: unknown; cleared?: unknown; items: unknown[] };
  return {
    seen: typeof d.seen === 'number' ? d.seen : 0,
    cleared: typeof d.cleared === 'number' ? d.cleared : 0,
    items: d.items.filter((n): n is LocalNotice => n !== null && typeof n === 'object' && typeof (n as LocalNotice).t === 'number'),
  };
}

/** 화면 알림과 플랫폼 알림을 최신순으로(비운 시각 이전의 플랫폼 알림은 뺀다). `pageName` 은 화면 알림의 출처 글을 만든다. */
export function mergeNotices(d: NoticeRecord, server: readonly NoticeView[], pageName: (page: string) => string): NoticeView[] {
  const local = d.items.map((n) => ({
    t: n.t,
    m: String(n.m ?? ''),
    b: null,
    k: n.k ?? '',
    link: null,
    src: n.p ? pageName(n.p) : '',
  }));
  return [...server.filter((n) => n.t > d.cleared), ...local].sort((a, b) => b.t - a.t);
}

/** 종의 배지: 새 알림 수와 색(오류가 있으면 err, 경고나 대기면 warn). */
export function badgeOf(all: readonly NoticeView[], seen: number): { readonly count: number; readonly hot: '' | 'err' | 'warn' } {
  const fresh = all.filter((n) => n.t > seen);
  const hot = fresh.some((n) => n.k === 'err') ? 'err' : fresh.some((n) => n.k === 'wait' || n.k === 'warn') ? 'warn' : '';
  return { count: fresh.length, hot };
}

/** 한 건 더하기(최신이 앞, 최대 100건). */
export function addTo(d: NoticeRecord, msg: string, kind: string, page: string, now: number, open: boolean): NoticeRecord {
  const items = [{ t: now, m: msg.slice(0, MESSAGE_MAX), k: kind, p: page }, ...d.items].slice(0, NOTICE_MAX);
  return { ...d, items, seen: open ? now : d.seen };
}

export interface NoticeState {
  readonly local: NoticeRecord;
  readonly server: readonly NoticeView[];
  readonly open: boolean;
  /** 열기 직전까지 읽은 시각. 그 뒤의 것을 강조한다 */
  readonly seenAtOpen: number;
  /** 서버 목록을 한 번이라도 받았는가 */
  readonly loaded: boolean;
}

export interface Notices {
  /** 지금 보이는 화면(화면 알림의 출처) */
  setPage(id: string): void;
  add(msg: string, kind?: string): void;
  setOpen(open: boolean): void;
  toggle(): void;
  clear(): void;
  setServer(items: readonly NoticeView[]): void;
  snapshot(): NoticeState;
  subscribe(fn: () => void): () => void;
}

/** 알림함 하나(앱에 하나). `key` 는 localStorage 의 키. */
export function createNotices(key: string): Notices {
  const listeners = new Set<() => void>();
  let page = '';
  /**
   * 이 문서가 마지막으로 읽거나 쓴 값. 저장소가 막힌 브라우저에서도 읽음 시각과 화면 알림이 매번 빈 값으로 돌아가지 않게.
   */
  let mem: NoticeRecord = EMPTY_RECORD;
  const readLocal = (): NoticeRecord => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (isRecord(v)) {
        mem = parseRecord(v);
      }
    } catch {
      // 저장소가 막혔거나 깨진 값이다
    }
    return mem;
  };
  let state: NoticeState = { local: EMPTY_RECORD, server: [], open: false, seenAtOpen: 0, loaded: false };
  const set = (next: Partial<NoticeState>, persist = false): void => {
    state = { ...state, ...next };
    if (persist) {
      mem = state.local;
      try {
        localStorage.setItem(key, JSON.stringify(state.local));
      } catch {
        // 저장소가 가득 찼거나 막혔다. 이 화면의 메모리 값만 쓴다
      }
    }
    listeners.forEach((fn) => fn());
  };
  if (typeof window !== 'undefined') {
    state = { ...state, local: readLocal() };
    // 다른 문서(다른 브라우저 탭, 따로 띄운 창)에서 쌓인 알림
    window.addEventListener('storage', (e) => {
      if (e.key === key) {
        set({ local: readLocal() });
      }
    });
  }
  const setOpen = (open: boolean): void => {
    if (open === state.open) {
      return;
    }
    if (!open) {
      set({ open });
      return;
    }
    const local = readLocal();
    set({ open, seenAtOpen: local.seen, local: { ...local, seen: Date.now() } }, true);
  };
  return {
    setPage: (id) => {
      page = id;
    },
    add: (msg, kind = '') => {
      if (msg !== '') {
        set({ local: addTo(readLocal(), msg, kind, page, Date.now(), state.open) }, true);
      }
    },
    setOpen,
    toggle: () => setOpen(!state.open),
    clear: () => {
      const now = Date.now();
      set({ local: { seen: now, cleared: now, items: [] } }, true);
    },
    setServer: (items) => {
      const local = readLocal();
      // 처음 쓰는 브라우저: 지난 알림을 새 알림으로 세지 않는다. 열려 있으면 읽은 것으로
      const markSeen = (!state.loaded && local.seen === 0) || state.open;
      set({ server: items, loaded: true, local: markSeen ? { ...local, seen: Date.now() } : local }, markSeen);
    },
    snapshot: () => state,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

export function useNotices(notices: Notices): NoticeState {
  return useSyncExternalStore(notices.subscribe, notices.snapshot, notices.snapshot);
}
