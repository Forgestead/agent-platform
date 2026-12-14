/**
 * 런 비교 표의 기준 실험(프로젝트마다 하나, 시험: test/baseline.test.ts).
 *
 * 현황과 실험 탭은 숨겨져도 그려진 채 남으므로, 두 표가 같은 값을 보도록 한 곳에 두고 바뀌면 둘 다 다시 그린다.
 * 프로젝트를 바꾸면 그 프로젝트의 값을 읽는다(컴포넌트 상태에 처음 값만 담지 않는다). 저장소를 쓸 수 없으면 이 화면의
 * 메모리 값만 쓴다. 다른 브라우저 탭에서 바꾼 것은 `storage` 이벤트로 따라간다.
 */
import { useSyncExternalStore } from 'react';

import { KEYS, readText, writeText } from '../lib/storage.ts';

const listeners = new Set<() => void>();
/** 이 화면에서 정한 값(저장소에 못 써도 남는다). 다른 탭에서 바뀌면 비우고 저장소를 다시 읽는다. */
const memory = new Map<number, number | null>();

const keyOf = (projectId: number) => `${KEYS.baselinePrefix}${projectId}`;

/** 저장한 글에서 실험 id 읽기: 양의 정수만, 아니면 null. */
export function savedId(text: string | null): number | null {
  const v = Number(text);
  return text !== null && text.trim() !== '' && Number.isSafeInteger(v) && v > 0 ? v : null;
}

/** 그 프로젝트에서 고른 기준 실험 id(고르지 않았으면 null: 기본을 쓴다). */
export function readBaseline(projectId: number): number | null {
  return memory.has(projectId) ? (memory.get(projectId) ?? null) : savedId(readText(keyOf(projectId)));
}

/** 기준 실험을 정한다(null 이면 기본으로). 보는 표 모두에 알린다. */
export function writeBaseline(projectId: number, id: number | null): void {
  memory.set(projectId, id);
  writeText(keyOf(projectId), id === null ? null : String(id));
  listeners.forEach((fn) => fn());
}

export function subscribeBaseline(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(KEYS.baselinePrefix)) {
      memory.clear();
      fn();
    }
  };
  const win = typeof window === 'undefined' ? null : window;
  win?.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    win?.removeEventListener('storage', onStorage);
  };
}

/** 그 프로젝트의 기준 실험 id. 바뀌면(이 화면의 다른 표, 다른 탭, 프로젝트 바꾸기) 다시 그린다. */
export function useBaseline(projectId: number): number | null {
  const read = () => readBaseline(projectId);
  return useSyncExternalStore(subscribeBaseline, read, read);
}
