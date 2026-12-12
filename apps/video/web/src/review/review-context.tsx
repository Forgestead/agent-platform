import type { FeedbackComment, ItemKey, VersionDiff } from '@api/stage-data.ts';
import type { VersionView } from '@api/types.ts';
import { createContext, useContext, useSyncExternalStore } from 'react';

/**
 * 검토 중인 판의 항목별 코멘트 초안. 판 id 마다 sessionStorage 에 둔다 — 다른 화면에 다녀와도 쓰던 코멘트가 남는다.
 * 피드백을 보내면 지운다.
 */
const PREFIX = 'va-review:';
const listeners = new Set<() => void>();
const cache = new Map<number, ReadonlyMap<ItemKey, string>>();

function read(versionId: number): ReadonlyMap<ItemKey, string> {
  const hit = cache.get(versionId);
  if (hit !== undefined) return hit;
  let map: ReadonlyMap<ItemKey, string> = new Map();
  try {
    const raw = sessionStorage.getItem(PREFIX + versionId);
    if (raw !== null) map = new Map(Object.entries(JSON.parse(raw) as Record<string, string>));
  } catch {
    // 깨진 초안은 버린다
  }
  cache.set(versionId, map);
  return map;
}

function write(versionId: number, map: ReadonlyMap<ItemKey, string>): void {
  cache.set(versionId, map);
  try {
    if (map.size === 0) sessionStorage.removeItem(PREFIX + versionId);
    else sessionStorage.setItem(PREFIX + versionId, JSON.stringify(Object.fromEntries(map)));
  } catch {
    // 저장하지 못해도 이번 화면에는 남는다
  }
  listeners.forEach((fn) => fn());
}

export const drafts = {
  set(versionId: number, key: ItemKey, text: string): void {
    const next = new Map(read(versionId));
    if (text.trim() === '') next.delete(key);
    else next.set(key, text);
    write(versionId, next);
  },
  clear(versionId: number): void {
    write(versionId, new Map());
  },
  list(versionId: number): FeedbackComment[] {
    return [...read(versionId)].map(([item, text]) => ({ item, text }));
  },
};

export function useDrafts(versionId: number): ReadonlyMap<ItemKey, string> {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => read(versionId),
    () => read(versionId),
  );
}

/** 카드가 아는 검토 문맥: 지금 보는 판, 코멘트를 쓸 수 있는가, 앞 판과의 차이, 자료 이름. */
export interface Review {
  readonly projectId: number;
  readonly version: VersionView;
  /** 현재 판이고 피드백을 줄 수 있으면 true(코멘트 칸이 열린다). */
  readonly editable: boolean;
  readonly diff: VersionDiff;
  readonly assetNames: ReadonlyMap<number, string>;
}

export const ReviewContext = createContext<Review | null>(null);

export function useReview(): Review {
  const r = useContext(ReviewContext);
  if (r === null) throw new Error('ReviewContext 밖에서 썼습니다.');
  return r;
}
