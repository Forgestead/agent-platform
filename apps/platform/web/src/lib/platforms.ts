import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import type { PlatformUpdate, UpdatesView } from '@api/updates.ts';
import { CATALOG, type CatalogEntry, PLANNED, type PlannedEntry } from '@forgestead/contract/catalog.ts';

/** 설정의 「플랫폼」이 그리는 플랫폼 하나. 켜진 적이 없어 모르는 아이콘과 색은 소개의 것으로 채운다. */
export interface Module {
  readonly p: PlatformOverview;
  readonly update: PlatformUpdate | undefined;
  readonly info: CatalogEntry | undefined;
}

/** 설치한 것(설치하는 중인 것까지)과 설치할 수 있는 것 */
export function modulesOf(
  view: OverviewView,
  updates: UpdatesView | null,
): { readonly mine: readonly Module[]; readonly free: readonly Module[] } {
  const all = view.platforms.map((p): Module => {
    const info = CATALOG[p.id];
    return {
      p: { ...p, icon: p.icon ?? info?.icon ?? null, accent: p.accent ?? info?.accent ?? null },
      update: updates?.platforms.find((u) => u.id === p.id),
      info,
    };
  });
  const installed = (m: Module): boolean => m.p.state !== 'missing' || (m.update?.job ?? null) !== null;
  return { mine: all.filter(installed), free: all.filter((m) => !installed(m)) };
}

const matches = (query: string, texts: readonly (string | undefined)[]): boolean => {
  const text = texts.join(' ').toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((w) => text.includes(w));
};

/** 이름이나 하는 일에 검색어가 모두 들어 있는 것 */
export function findModules(list: readonly Module[], query: string): readonly Module[] {
  return list.filter(({ p, info }) => matches(query, [p.label, p.name, info?.summary, ...(info?.does ?? [])]));
}

/** 아직 설치할 수 없는 것 가운데 검색어가 들어 있는 것. 이미 나온 플랫폼은 빼는 것을 잊었어도 보이지 않는다. */
export function findPlanned(view: OverviewView, query: string): readonly PlannedEntry[] {
  return PLANNED.filter((e) => view.platforms.every((p) => p.id !== e.id) && matches(query, [e.label, e.summary]));
}

/** 칸 하나의 높이와 사이. `platforms.css` 의 `.node` 높이(92)와 `.col` 의 간격(16)을 더한 값이다. */
export const ROW = 108;
export const WIRE_WIDTH = 120;

/** 왼쪽과 오른쪽에 번갈아 놓는다 */
export function sides<T>(list: readonly T[]): readonly [readonly T[], readonly T[]] {
  return [list.filter((_, i) => i % 2 === 0), list.filter((_, i) => i % 2 === 1)];
}

/** 가운데에서 `count` 칸 가운데 `i` 번째 칸으로 가는 선. 칸은 위아래 가운데로 모여 있다. */
export function wire(i: number, count: number, height: number, side: 'left' | 'right'): { readonly d: string; readonly y: number } {
  const mid = height / 2;
  const y = mid + (i - (count - 1) / 2) * ROW;
  const x = (v: number): number => (side === 'left' ? v : WIRE_WIDTH - v);
  return { d: `M${x(0)} ${y}C${x(64)} ${y} ${x(56)} ${mid} ${x(WIRE_WIDTH)} ${mid}`, y };
}

/** `개발, 영상과 연결` */
export function linkedTo(names: readonly string[]): string {
  const last = names.at(-1)?.at(-1);
  if (last === undefined) {
    return '';
  }
  const code = last.charCodeAt(0) - 0xac00;
  return `${names.join(', ')}${code >= 0 && code < 11_172 && code % 28 !== 0 ? '과' : '와'} 연결`;
}
