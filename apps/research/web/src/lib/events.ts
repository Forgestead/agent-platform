import type { LiveMessage } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * 실시간 알림 하나(`/api/events`, SSE). 이벤트 이름이 메시지 `type`(job, activity, queue, record, maintain)이다.
 * 끊기면 브라우저가 다시 붙는다(EventSource 기본 동작). 서버가 거절해 아주 닫힌 연결은 직접 다시 붙는다(2초에서 두 배씩, 30초까지).
 * 다시 붙으면 `onReconnect` 구독자에게 알린다: 끊긴 동안 놓친 변경을 화면이 새로 읽는다.
 */
export type LiveState = 'connecting' | 'on' | 'retry';

type Listener = (m: LiveMessage) => void;

const RETRY_MS = 2000;
const RETRY_MAX_MS = 30_000;
const TYPES = ['job', 'activity', 'queue', 'record', 'maintain'] as const;

const messageListeners = new Set<Listener>();
const reconnectListeners = new Set<() => void>();
const stateListeners = new Set<() => void>();
let state: LiveState = 'connecting';

function setState(next: LiveState): void {
  if (state !== next) {
    state = next;
    stateListeners.forEach((fn) => fn());
  }
}

/** 받은 글을 메시지로(모양이 아니면 null). */
export function parseLive(type: string, data: string): LiveMessage | null {
  try {
    const m = JSON.parse(data) as { type?: unknown } | null;
    return m !== null && typeof m === 'object' && m.type === type ? (m as LiveMessage) : null;
  } catch {
    return null;
  }
}

/** 연결을 연다(앱에서 한 번). 돌려준 함수로 닫는다. */
export function startLive(): () => void {
  if (typeof EventSource === 'undefined') {
    return () => {};
  }
  let es: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  let opened = false;
  let stopped = false;
  const connect = () => {
    const s = new EventSource(appUrl('/api/events'));
    es = s;
    setState(opened ? 'retry' : 'connecting');
    s.onopen = () => {
      tries = 0;
      setState('on');
      if (opened) {
        reconnectListeners.forEach((fn) => fn());
      }
      opened = true;
    };
    s.onerror = () => {
      setState('retry');
      if (s.readyState === EventSource.CLOSED && !stopped) {
        s.close();
        timer = setTimeout(connect, Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** tries++));
      }
    };
    for (const type of TYPES) {
      s.addEventListener(type, (ev) => {
        const m = parseLive(type, (ev as MessageEvent<string>).data);
        if (m !== null) {
          messageListeners.forEach((fn) => fn(m));
        }
      });
    }
  };
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    es?.close();
  };
}

export function onLive(fn: Listener): () => void {
  messageListeners.add(fn);
  return () => {
    messageListeners.delete(fn);
  };
}

export function onReconnect(fn: () => void): () => void {
  reconnectListeners.add(fn);
  return () => {
    reconnectListeners.delete(fn);
  };
}

const subscribeState = (fn: () => void) => {
  stateListeners.add(fn);
  return () => {
    stateListeners.delete(fn);
  };
};
const snapshot = () => state;

export function useLiveState(): LiveState {
  return useSyncExternalStore(subscribeState, snapshot, snapshot);
}

/** 실시간 메시지를 받는다. `fn` 은 바뀌어도 다시 구독하지 않는다(마지막 것을 부른다). */
export function useLiveMessage(fn: Listener): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onLive((m) => ref.current(m)), []);
}

/** 다시 연결될 때 부른다. */
export function useReconnect(fn: () => void): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onReconnect(() => ref.current()), []);
}
