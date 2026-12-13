import { useSyncExternalStore } from 'react';

/** 활동 서랍의 열림과 고른 작업. 상단 작업 줄 단추(Alt+J), 단계 화면의 「활동 보기」가 연다. */
interface DrawerState {
  readonly open: boolean;
  readonly jobId: number | null;
}

const listeners = new Set<() => void>();
let state: DrawerState = { open: false, jobId: null };

function set(next: DrawerState): void {
  state = next;
  listeners.forEach((fn) => fn());
}

export const drawer = {
  open(jobId: number | null = null): void {
    set({ open: true, jobId: jobId ?? state.jobId });
  },
  select(jobId: number): void {
    set({ ...state, jobId });
  },
  close(): void {
    set({ ...state, open: false });
  },
  toggle(): void {
    set({ ...state, open: !state.open });
  },
};

export function useDrawer(): DrawerState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
    () => state,
  );
}
