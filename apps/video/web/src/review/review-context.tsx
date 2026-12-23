import type { ItemField } from '@api/item-fields.ts';
import type { FeedbackComment, ItemKey, VersionDiff } from '@api/stage-data.ts';
import type { VersionView } from '@api/types.ts';
import { createContext, useContext, useSyncExternalStore } from 'react';

import { KEYS, readText, writeText } from '../lib/storage.ts';

/**
 * 검토 중인 판의 항목별 코멘트 초안. 판 id 마다 sessionStorage(`KEYS.reviewPrefix`)에 둔다 — 다른 화면에 다녀와도 쓰던 코멘트가 남는다.
 * 피드백을 보내면 지운다.
 */
const listeners = new Set<() => void>();
const cache = new Map<number, ReadonlyMap<ItemKey, string>>();

function read(versionId: number): ReadonlyMap<ItemKey, string> {
  const hit = cache.get(versionId);
  if (hit !== undefined) {
    return hit;
  }
  let map: ReadonlyMap<ItemKey, string> = new Map();
  const raw = readText(KEYS.reviewPrefix + versionId, 'session');
  try {
    if (raw !== null) {
      map = new Map(Object.entries(JSON.parse(raw) as Record<string, string>));
    }
  } catch {
    // 깨진 초안은 버린다
  }
  cache.set(versionId, map);
  return map;
}

function write(versionId: number, map: ReadonlyMap<ItemKey, string>): void {
  cache.set(versionId, map);
  // 저장하지 못해도 이번 화면에는 남는다
  writeText(KEYS.reviewPrefix + versionId, map.size === 0 ? null : JSON.stringify(Object.fromEntries(map)), 'session');
  listeners.forEach((fn) => fn());
}

export const drafts = {
  set(versionId: number, key: ItemKey, text: string): void {
    const next = new Map(read(versionId));
    if (text.trim() === '') {
      next.delete(key);
    } else {
      next.set(key, text);
    }
    write(versionId, next);
  },
  clear(versionId: number): void {
    write(versionId, new Map());
  },
  list(versionId: number): FeedbackComment[] {
    return [...read(versionId)].map(([item, text]) => ({ item, text }));
  },
};

/**
 * 검토 중인 판의 전체 피드백 글 초안(판 id 마다 sessionStorage, `KEYS.reviewTextPrefix`). 검토 막대가 쓰고, 기획 화면의
 * 「지금 설정에 맞춰 다시 하기」도 함께 보낸 뒤 비운다 — 둘이 같은 값을 보게 저장소 하나로 둔다. 저장하지 못해도 화면에는 남는다.
 */
const textCache = new Map<number, string>();

function readTextDraft(versionId: number): string {
  const hit = textCache.get(versionId);
  if (hit !== undefined) {
    return hit;
  }
  const text = readText(KEYS.reviewTextPrefix + versionId, 'session') ?? '';
  textCache.set(versionId, text);
  return text;
}

export const feedbackDrafts = {
  get: readTextDraft,
  set(versionId: number, text: string): void {
    textCache.set(versionId, text);
    writeText(KEYS.reviewTextPrefix + versionId, text === '' ? null : text, 'session');
    listeners.forEach((fn) => fn());
  },
};

export function useFeedbackDraft(versionId: number): string {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => readTextDraft(versionId),
    () => readTextDraft(versionId),
  );
}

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
  /** 이 판의 항목 칸(`itemFields`). */
  readonly fields: ReadonlyMap<ItemKey, readonly ItemField[]>;
  /** 비교하는 앞 판(`diff.fromVersion`)의 항목 칸. 첫 판이거나 앞 판을 찾지 못하면 null. */
  readonly beforeFields: ReadonlyMap<ItemKey, readonly ItemField[]> | null;
}

export const ReviewContext = createContext<Review | null>(null);

export function useReview(): Review {
  const r = useContext(ReviewContext);
  if (r === null) {
    throw new Error('ReviewContext 밖에서 썼습니다.');
  }
  return r;
}
