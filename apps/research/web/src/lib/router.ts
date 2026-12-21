import { useSyncExternalStore } from 'react';

/**
 * 탭 주소: `/`(현황), `/literature`, `/experiments`, `/chat`, `/lab`(연구실). 탭 안의 고른 것은 쿼리로 둔다
 * (`/literature?tab=library&ref=3`, `/experiments?id=5`, `/chat?job=12`). 서버는 점이 없는 주소를 모두 index.html 로 돌려준다.
 */
export type TabId = 'overview' | 'literature' | 'experiments' | 'chat' | 'lab';

export interface TabDef {
  readonly id: TabId;
  readonly path: string;
  readonly label: string;
  /** Alt+숫자 */
  readonly key: number;
}

export const TABS: readonly TabDef[] = [
  { id: 'overview', path: '/', label: '현황', key: 1 },
  { id: 'literature', path: '/literature', label: '문헌', key: 2 },
  { id: 'experiments', path: '/experiments', label: '실험', key: 3 },
  { id: 'chat', path: '/chat', label: '대화', key: 4 },
  // 연구 하네스: 파일 목록, Manager 대화, 작업과 검증, 실험 그래프를 한 화면에(`/lab?task=3`, `/lab?run=2`, `/lab?file=...`)
  { id: 'lab', path: '/lab', label: '연구실', key: 5 },
];

export interface Route {
  readonly tab: TabId;
  readonly query: URLSearchParams;
  /** 주소 전체(같은지 비교용) */
  readonly href: string;
}

/** 경로 -> 탭(모르는 경로는 현황). */
export function tabOf(pathname: string): TabId {
  const p = pathname.replace(/\/+$/, '') || '/';
  return TABS.find((t) => t.path === p)?.id ?? 'overview';
}

export function tabPath(tab: TabId): string {
  return TABS.find((t) => t.id === tab)?.path ?? '/';
}

/** 탭과 쿼리로 주소를 만든다(값이 null·빈 글인 쿼리는 뺀다). */
export function hrefOf(tab: TabId, query: Readonly<Record<string, string | number | null | undefined>> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== null && v !== undefined && v !== '') {
      q.set(k, String(v));
    }
  }
  const s = q.toString();
  return `${tabPath(tab)}${s === '' ? '' : `?${s}`}`;
}

function read(): Route {
  return { tab: tabOf(location.pathname), query: new URLSearchParams(location.search), href: location.pathname + location.search };
}

const listeners = new Set<() => void>();
let current: Route = typeof location === 'undefined' ? { tab: 'overview', query: new URLSearchParams(), href: '/' } : read();

function update(): void {
  const next = read();
  if (next.href !== current.href) {
    current = next;
    listeners.forEach((fn) => fn());
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', update);
}

/** 주소를 바꾼다(문서를 다시 읽지 않는다). `replace` 면 뒤로 가기 기록을 남기지 않는다. */
export function navigate(href: string, replace = false): void {
  if (href === current.href) {
    return;
  }
  if (replace) {
    history.replaceState(null, '', href);
  } else {
    history.pushState(null, '', href);
  }
  update();
  if (!replace) {
    window.scrollTo({ top: 0 });
  }
}

/** 지금 탭의 쿼리 하나만 바꾼다(기록은 바꿔 쓴다). */
export function setQuery(patch: Readonly<Record<string, string | number | null>>): void {
  const q = new URLSearchParams(current.query);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === '') {
      q.delete(k);
    } else {
      q.set(k, String(v));
    }
  }
  const s = q.toString();
  navigate(`${tabPath(current.tab)}${s === '' ? '' : `?${s}`}`, true);
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const snapshot = () => current;

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** 쿼리의 양의 정수 하나(없거나 틀리면 null). */
export function queryId(q: URLSearchParams, key: string): number | null {
  const v = Number(q.get(key));
  return Number.isSafeInteger(v) && v > 0 ? v : null;
}
