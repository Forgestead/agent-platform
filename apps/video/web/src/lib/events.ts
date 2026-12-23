import type { ServerEvent } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * 실시간 이벤트(`/api/events`) 연결 하나를 화면 전체가 함께 쓴다. 끊기면 브라우저(EventSource)가 다시 붙고,
 * 다시 붙으면 구독자에게 `reconnect` 를 알려 화면이 놓친 것을 다시 읽게 한다.
 */
export type LiveState = 'connecting' | 'open' | 'closed';

type Listener = (event: ServerEvent | { readonly type: 'reconnect' }) => void;

const TYPES = ['job', 'activity', 'queue', 'record', 'maintain'] as const;
const listeners = new Set<Listener>();
const stateListeners = new Set<() => void>();
let source: EventSource | null = null;
let state: LiveState = 'connecting';
let opened = false;

function setState(next: LiveState): void {
  if (state !== next) {
    state = next;
    stateListeners.forEach((fn) => fn());
  }
}

function emit(event: ServerEvent | { readonly type: 'reconnect' }): void {
  for (const fn of [...listeners]) {
    try {
      fn(event);
    } catch (e) {
      console.error(e);
    }
  }
}

export function startEvents(): void {
  if (source !== null) {
    return;
  }
  source = new EventSource(appUrl('/api/events'));
  source.onopen = () => {
    setState('open');
    if (opened) {
      emit({ type: 'reconnect' });
    }
    opened = true;
  };
  source.onerror = () => setState(source?.readyState === EventSource.CLOSED ? 'closed' : 'connecting');
  for (const type of TYPES) {
    source.addEventListener(type, (e) => {
      try {
        emit(JSON.parse((e as MessageEvent<string>).data) as ServerEvent);
      } catch {
        // 깨진 메시지는 건너뛴다
      }
    });
  }
}

/** 컴포넌트 밖에서 이벤트를 받는다. 돌려준 함수로 끊는다. */
export function onServerEvent(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 이벤트를 받는다. 처리기는 매번 바뀌어도 된다(마지막 것을 부른다). */
export function useServerEvents(handler: Listener): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => onServerEvent((e) => ref.current(e)), []);
}

export function useLiveState(): LiveState {
  return useSyncExternalStore(
    (fn) => {
      stateListeners.add(fn);
      return () => stateListeners.delete(fn);
    },
    () => state,
    () => state,
  );
}
