import type { OverviewView } from '@api/overview.ts';

import { noticesOf } from './overview.ts';

/** 홈을 마지막으로 본 때(`seen`)와, 이번에 「지난번」으로 치는 때(`since`). epoch 밀리초 */
export interface Visit {
  readonly seen: number;
  readonly since: number | null;
}

/** 이만큼 자리를 비웠다 오면 새로 온 것으로 본다. 플랫폼을 오가며 홈을 다시 열 때마다 바뀌지 않게 한다. */
const AWAY_MS = 30 * 60_000;

export function visit(last: Visit | null, now: number): Visit {
  if (last === null) {
    return { seen: now, since: null };
  }
  return { seen: now, since: now - last.seen >= AWAY_MS ? last.seen : last.since };
}

export interface Recap {
  readonly since: string;
  readonly done: number;
  readonly failed: number;
  /** 그 사이에 생겨 아직 기다리는 확인할 일 */
  readonly turns: number;
}

/** 지난번에 본 뒤로 끝난 작업과 새로 생긴 확인할 일. 아무 일도 없었으면 null */
export function recapOf(v: OverviewView, since: number | null): Recap | null {
  if (since === null) {
    return null;
  }
  const after = (x: { readonly at: string }): boolean => Date.parse(x.at) > since;
  const ended = noticesOf(v).filter((n) => n.pushKind === 'done' && after(n));
  const failed = ended.filter((n) => n.level === 'error').length;
  const turns = v.platforms.flatMap((p) => p.status?.turns ?? []).filter(after).length;
  return ended.length + turns === 0 ? null : { since: new Date(since).toISOString(), done: ended.length - failed, failed, turns };
}

const KEY = 'forgestead-home-visit';

/** 이번에 본 것을 적고 「지난번」을 돌려준다. 가려진 탭은 본 것으로 치지 않는다. 저장소를 쓸 수 없는 브라우저면 null */
export function touchVisit(now: number): number | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Visit | null;
    const last = typeof saved?.seen === 'number' ? saved : null;
    if (document.hidden) {
      return last?.since ?? null;
    }
    const next = visit(last, now);
    localStorage.setItem(KEY, JSON.stringify(next));
    return next.since;
  } catch {
    return null;
  }
}
