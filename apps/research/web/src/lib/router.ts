import { appUrl, here, localPath } from '@forgestead/contract/base.ts';
import { type MouseEvent, useSyncExternalStore } from 'react';

/**
 * 탭 주소: `/`(현황), `/literature`, `/experiments`, `/chat`. 탭 안의 고른 것은 쿼리로 둔다
 * (`/literature?tab=library&ref=3`, `/experiments?id=5`, `/chat?job=12`, 작업은 `/?task=3`, 펴 둔 할 일은 `/?show=todos`, 에이전트의 실험은 `/experiments?run=2`). 서버는 점이 없는 주소를 모두 index.html 로 돌려준다.
 */
export type TabId = 'overview' | 'literature' | 'experiments' | 'chat' | 'start' | 'settings';

export interface TabDef {
  readonly id: TabId;
  readonly path: string;
  readonly label: string;
  /** Alt+숫자. 0 은 없음 */
  readonly key: number;
}

export const TABS: readonly TabDef[] = [
  { id: 'overview', path: '/', label: '현황', key: 1 },
  { id: 'literature', path: '/literature', label: '문헌', key: 2 },
  { id: 'experiments', path: '/experiments', label: '실험', key: 3 },
  { id: 'chat', path: '/chat', label: '대화', key: 4 },
];
/** 화면 전부: 상단 탭과, 탭이 아닌 「새 연구 시작하기」(`/start`), 톱니바퀴로 여는 「설정」(`/settings?study=2`, `/settings?s=backup`). */
export const SCREEN_DEFS: readonly TabDef[] = [
  ...TABS,
  { id: 'start', path: '/start', label: '새 연구 시작하기', key: 0 },
  { id: 'settings', path: '/settings', label: '설정', key: 5 },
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
  return SCREEN_DEFS.find((t) => t.path === p)?.id ?? 'overview';
}

export function tabPath(tab: TabId): string {
  return SCREEN_DEFS.find((t) => t.id === tab)?.path ?? '/';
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

/**
 * 밖에서 온 링크의 프로젝트(`/experiments?project=2&id=5`)와 그것을 뺀 쿼리. 고른 프로젝트는 주소가 아니라 저장소에 두므로
 * (store.ts), 처음 열 때 한 번 읽고 주소에서 뺀다. 남겨 두면 프로젝트를 바꾼 뒤 새로 고칠 때 되돌아간다.
 */
export function splitProject(search: string): { readonly projectId: number | null; readonly search: string } {
  const q = new URLSearchParams(search);
  const projectId = queryId(q, 'project');
  if (!q.has('project')) {
    return { projectId, search };
  }
  q.delete('project');
  const rest = q.toString();
  return { projectId, search: rest === '' ? '' : `?${rest}` };
}

/** 이 화면을 연 링크가 가리킨 프로젝트. 없으면 null. */
export const linkedProject: number | null = takeProject();

function takeProject(): number | null {
  if (typeof location === 'undefined') {
    return null;
  }
  const { projectId, search } = splitProject(location.search);
  if (search !== location.search) {
    history.replaceState(null, '', location.pathname + search + location.hash);
  }
  return projectId;
}

/**
 * 0.20.0 에서 없앤 연구실(`/lab`)의 새 주소. 이미 나간 알림과 푸시, 저장해 둔 링크가 옛 주소를 갖고 있다.
 * 실험 실행은 실험으로, 나머지는 현황으로 간다. 옛 주소가 아니면 null.
 */
export function movedHref(pathname: string, search: string): string | null {
  if (pathname.replace(/\/+$/, '') !== '/lab') {
    return null;
  }
  const q = new URLSearchParams(search);
  const run = queryId(q, 'run');
  return run === null ? hrefOf('overview', { task: queryId(q, 'task') }) : hrefOf('experiments', { run });
}

function read(): Route {
  const moved = movedHref(here(), location.search);
  if (moved !== null) {
    history.replaceState(null, '', appUrl(moved));
  }
  const path = here();
  return { tab: tabOf(path), query: new URLSearchParams(location.search), href: path + location.search };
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
    history.replaceState(null, '', appUrl(href));
  } else {
    history.pushState(null, '', appUrl(href));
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

export type LiteratureTab = 'compare' | 'library' | 'search';

/** 문헌의 하위 탭. 없으면 「한눈에」인데, 문헌 하나를 가리킨 옛 링크(`/literature?ref=3`)는 그 문헌이 있는 서재다. */
export function literatureTab(q: URLSearchParams): LiteratureTab {
  const raw = q.get('tab');
  if (raw === 'compare' || raw === 'library' || raw === 'search') {
    return raw;
  }
  return q.has('ref') ? 'library' : 'compare';
}

/** `<a href>` 의 클릭을 새로 고침 없는 이동으로 바꾼다(가운데 클릭과 Ctrl 클릭은 그대로 새 탭). */
export function onLink(e: MouseEvent<HTMLAnchorElement>): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
    return;
  }
  const href = localPath(e.currentTarget.getAttribute('href') ?? '');
  if (href !== null) {
    e.preventDefault();
    navigate(href);
  }
}
