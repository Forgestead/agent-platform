import type { MaintainOverview } from '@api/maintain.ts';
import { useSyncExternalStore } from 'react';

import { api } from '../lib/api.ts';
import { onLive, onReconnect } from '../lib/events.ts';
import { KEYS, readText, writeText } from '../lib/storage.ts';
import { toast } from '../ui/toast.tsx';

/**
 * 「플랫폼 관리」(상단 렌치 단추, Alt+M)의 열림 상태와 기본 정보. 쓸 수 없는 설치(소스 저장소 없음)면 단추를 숨긴다.
 * 정보는 처음, 다시 연결됐을 때, 요청의 상태가 바뀌었다는 실시간 알림이 올 때 읽는다(주기로 묻지 않는다).
 */
interface State {
  readonly info: MaintainOverview | null;
  readonly open: boolean;
}

const listeners = new Set<() => void>();
let state: State = { info: null, open: false };

function set(next: Partial<State>): void {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn());
}

export const maintainDialog = {
  /** 기본 정보를 다시 읽는다. 실패하면 앞 값 그대로. */
  async refresh(): Promise<MaintainOverview | null> {
    try {
      set({ info: await api.maintain.info() });
    } catch {
      // 다음 알림이나 다시 연결될 때 다시
    }
    return state.info;
  },
  async open(): Promise<void> {
    const info = state.info?.enabled === true ? state.info : await maintainDialog.refresh();
    if (info?.enabled !== true) {
      toast(info === null ? '플랫폼 관리를 쓸 수 없습니다.' : `플랫폼 관리: ${info.reason}`, 'warn');
      return;
    }
    set({ open: true });
  },
  close(): void {
    if (state.open) {
      set({ open: false });
    }
  },
  toggle(): void {
    if (state.open) {
      maintainDialog.close();
    } else {
      void maintainDialog.open();
    }
  },
};

/** 정보를 읽고 실시간 알림을 구독한다(앱에서 한 번). 「재시작 적용」으로 다시 열린 화면이면 창도 다시 연다. */
export function startMaintain(): () => void {
  if (readText(KEYS.maintainReopen) !== null) {
    writeText(KEYS.maintainReopen, null);
    void maintainDialog.open();
  } else {
    void maintainDialog.refresh();
  }
  const offLive = onLive((m) => {
    if (m.type === 'maintain' && m.change.kind === 'turn') {
      void maintainDialog.refresh();
    }
  });
  const offReconnect = onReconnect(() => void maintainDialog.refresh());
  return () => {
    offLive();
    offReconnect();
  };
}

export function useMaintain(): State {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
    () => state,
  );
}
