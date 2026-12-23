import type { ServerEvent } from '@api/types.ts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useServerEvents } from './events.ts';

export interface Loaded<T> {
  readonly data: T | null;
  readonly error: string | null;
  readonly loading: boolean;
  reload(): void;
}

/** 다시 읽기를 이만큼 모은다(작업 하나가 끝날 때 이벤트가 여러 개 온다). */
const DEBOUNCE_MS = 120;

/**
 * 데이터를 읽고, 관련 이벤트(`refreshOn` 이 참)가 오거나 실시간 연결이 다시 붙으면 다시 읽는다.
 * `key` 가 바뀌면(다른 프로젝트·단계) 처음부터 다시 읽는다.
 */
export function useLoad<T>(key: string, load: () => Promise<T>, refreshOn: (e: ServerEvent) => boolean): Loaded<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null; loading: boolean }>({
    key,
    data: null,
    error: null,
    loading: true,
  });
  const loadRef = useRef(load);
  loadRef.current = load;
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(() => {
    const mine = ++seq.current;
    loadRef
      .current()
      .then((data) => {
        if (mine === seq.current) {
          setState({ key, data, error: null, loading: false });
        }
      })
      .catch((e: unknown) => {
        if (mine === seq.current) {
          setState((s) => ({ key, data: s.key === key ? s.data : null, error: (e as Error).message, loading: false }));
        }
      });
  }, [key]);

  useEffect(() => {
    setState((s) => (s.key === key ? s : { key, data: null, error: null, loading: true }));
    reload();
    return () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
    };
  }, [key, reload]);

  useServerEvents((e) => {
    if (e.type === 'reconnect' || refreshOn(e)) {
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
      timer.current = setTimeout(reload, DEBOUNCE_MS);
    }
  });

  const current = state.key === key ? state : { data: null, error: null, loading: true };
  return { data: current.data, error: current.error, loading: current.loading, reload };
}

/** 이 프로젝트의 기록·작업 이벤트인가. */
export function aboutProject(projectId: number): (e: ServerEvent) => boolean {
  return (e) => (e.type === 'record' && e.change.projectId === projectId) || (e.type === 'job' && e.job.projectId === projectId);
}
