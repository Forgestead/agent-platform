import type {
  ActionResult,
  MaintainChange,
  MaintainOverview,
  MaintainStatus,
  MaintainSubmitBody,
  MaintainThread,
  MaintainTurnView,
} from '@forgestead/agent-core/api/maintain.ts';
import { useSyncExternalStore } from 'react';

/** 「플랫폼 관리」 창이 쓰는 화면에 바라는 것. 서버를 부르고, 저장하고, 묻는 방법은 화면마다 다르다. */
export interface MaintainHost {
  readonly api: {
    readonly info: () => Promise<MaintainOverview>;
    readonly status: () => Promise<MaintainStatus>;
    readonly thread: (id: number) => Promise<MaintainThread>;
    readonly submit: (body: MaintainSubmitBody) => Promise<MaintainTurnView>;
    readonly abort: (turnId: number) => Promise<ActionResult>;
    readonly push: () => Promise<ActionResult>;
    readonly restart: () => Promise<ActionResult>;
    /** 서버 프로세스가 뜬 시각. 재시작한 뒤 새 프로세스인지 가른다. */
    readonly startedAt: () => Promise<number>;
  };
  /** 실시간 알림을 받는다. 돌려준 함수로 끊는다. */
  readonly listen: (on: MaintainListener) => () => void;
  readonly read: (key: MaintainKey) => string | null;
  /** null 이면 지운다. */
  readonly write: (key: MaintainKey, value: string | null) => void;
  readonly confirm: (ask: MaintainAsk) => Promise<boolean>;
  /** 창을 열 수 없을 때의 안내. */
  readonly refuse: (text: string) => void;
}

/** 브라우저에 남기는 값: 마지막으로 본 대화, 고른 모델, 재시작 뒤 창을 다시 열지. */
export type MaintainKey = 'thread' | 'model' | 'reopen';

export interface MaintainListener {
  readonly change?: (change: MaintainChange) => void;
  /** 끊겼던 연결이 다시 붙었다. */
  readonly reconnect: () => void;
}

export interface MaintainAsk {
  readonly title: string;
  readonly body: string;
  readonly ok: string;
  /** 되돌리기 어려운 동작이면 참(빨간 단추). */
  readonly danger: boolean;
}

export interface MaintainState {
  readonly info: MaintainOverview | null;
  readonly open: boolean;
}

export type Maintain = ReturnType<typeof createMaintain>;

/**
 * 「플랫폼 관리」(위 막대의 렌치 단추, Alt+M)의 열림 상태와 기본 정보. 쓸 수 없는 설치(소스 저장소 없음)면 단추를 숨긴다.
 * 정보는 처음, 다시 연결됐을 때, 요청의 상태가 바뀌었다는 실시간 알림이 올 때 읽는다(주기로 묻지 않는다).
 * 화면마다 하나를 만들어 단추와 창에 넘긴다.
 */
export function createMaintain(host: MaintainHost) {
  const listeners = new Set<() => void>();
  let state: MaintainState = { info: null, open: false };
  const set = (next: Partial<MaintainState>): void => {
    state = { ...state, ...next };
    listeners.forEach((fn) => fn());
  };

  /** 기본 정보를 다시 읽는다. 실패하면 앞 값 그대로. */
  const refresh = async (): Promise<MaintainOverview | null> => {
    try {
      set({ info: await host.api.info() });
    } catch {
      // 다음 알림이나 다시 연결될 때 다시
    }
    return state.info;
  };
  const open = async (): Promise<void> => {
    const info = state.info?.enabled === true ? state.info : await refresh();
    if (info?.enabled !== true) {
      host.refuse(info === null ? '플랫폼 관리를 쓸 수 없습니다.' : `플랫폼 관리: ${info.reason}`);
      return;
    }
    set({ open: true });
  };
  const close = (): void => {
    if (state.open) {
      set({ open: false });
    }
  };

  return {
    host,
    refresh,
    open,
    close,
    toggle(): void {
      if (state.open) {
        close();
      } else {
        void open();
      }
    },
    /** 정보를 읽고 실시간 알림을 구독한다(앱에서 한 번). 「재시작 적용」으로 다시 열린 화면이면 창도 다시 연다. */
    start(): () => void {
      if (host.read('reopen') !== null) {
        host.write('reopen', null);
        void open();
      } else {
        void refresh();
      }
      return host.listen({
        change: (change) => {
          if (change.kind === 'turn') {
            void refresh();
          }
        },
        reconnect: () => void refresh(),
      });
    },
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    state: (): MaintainState => state,
  };
}

export function useMaintain(maintain: Maintain): MaintainState {
  return useSyncExternalStore(maintain.subscribe, maintain.state, maintain.state);
}
