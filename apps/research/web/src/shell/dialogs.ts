import { useSyncExternalStore } from 'react';

/** 어디서나 여는 창(새 프로젝트의 두 갈래 선택과 각각의 양식, 닫은 연구의 다음 연구 시작, 프로젝트 설정, 연구 개요). 한 번에 하나. */
export type DialogId = 'new-project' | 'open-project' | 'start-project' | 'next-study' | 'project-settings' | 'research-md' | null;

let current: DialogId = null;
const listeners = new Set<() => void>();

export function openDialog(id: DialogId): void {
  current = id;
  listeners.forEach((fn) => fn());
}

export function closeDialog(): void {
  openDialog(null);
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const snapshot = () => current;

export function useDialog(): DialogId {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
