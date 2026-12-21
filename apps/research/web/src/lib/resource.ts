import type { JobKind } from '@api/research.ts';
import type { LiveMessage } from '@api/views.ts';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

import { errorText, isAbort } from './api.ts';
import { useLiveMessage, useReconnect } from './events.ts';

export type RecordKind = Extract<LiveMessage, { type: 'record' }>['kind'];

/** 화면(탭)이 지금 보이는가. 가려진 화면은 실시간 변경을 표시만 해 두고 다시 보일 때 읽는다. */
export const VisibleContext = createContext(true);

export function useVisible(): boolean {
  return useContext(VisibleContext);
}

export interface ResourceOptions {
  /** 이 프로젝트의 변경만 본다. */
  readonly projectId: number | null;
  /** 이 기록 종류가 바뀌면 다시 읽는다. */
  readonly kinds?: readonly RecordKind[];
  /** 이 종류의 작업 상태가 바뀌면 다시 읽는다. */
  readonly jobKinds?: readonly JobKind[];
  /** 그 밖에 다시 읽을 메시지. */
  readonly match?: (m: LiveMessage) => boolean;
  /** 변경이 몰려 올 때 기다리는 시간(밀리초). */
  readonly delay?: number;
}

export interface Resource<T> {
  readonly data: T | null;
  readonly error: string | null;
  /** 처음 읽는 중(다시 읽을 때는 앞 값을 그대로 보인다) */
  readonly loading: boolean;
  readonly reload: () => void;
  /** 응답을 기다리지 않고 값을 바꿔 둔다(바로 보이는 변경). */
  readonly mutate: (fn: (d: T) => T) => void;
}

/**
 * 서버 값 하나를 읽고, 관련 실시간 알림이 오면 다시 읽는다(디바운스). `key` 가 바뀌면 앞 값을 비우고 새로 읽는다.
 * `key` 가 null 이면 읽지 않는다. 다시 연결되면 새로 읽는다(끊긴 동안 놓친 변경).
 */
export function useResource<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>, opts: ResourceOptions): Resource<T> {
  const visible = useVisible();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(key !== null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const keyRef = useRef(key);
  const seq = useRef(0);
  const ctrl = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stale = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const fetchNow = useCallback(() => {
    if (keyRef.current === null) {
      return;
    }
    const my = ++seq.current;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    loadRef
      .current(c.signal)
      .then((d) => {
        if (my === seq.current) {
          setData(d);
          setError(null);
          setLoading(false);
        }
      })
      .catch((e: unknown) => {
        if (my === seq.current && !isAbort(e)) {
          setError(errorText(e));
          setLoading(false);
        }
      });
  }, []);

  const reload = useCallback(() => {
    clearTimeout(timer.current);
    if (!visibleRef.current) {
      stale.current = true;
      return;
    }
    stale.current = false;
    fetchNow();
  }, [fetchNow]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    if (!visibleRef.current) {
      stale.current = true;
      return;
    }
    timer.current = setTimeout(() => {
      stale.current = false;
      fetchNow();
    }, optsRef.current.delay ?? 300);
  }, [fetchNow]);

  // 열쇠가 바뀌면 새로 읽는다
  useEffect(() => {
    keyRef.current = key;
    setData(null);
    setError(null);
    setLoading(key !== null);
    stale.current = false;
    if (key !== null) {
      fetchNow();
    }
    return () => {
      clearTimeout(timer.current);
      ctrl.current?.abort();
      seq.current++;
    };
  }, [key, fetchNow]);

  // 가려진 동안 바뀐 것이 있으면 다시 보일 때 읽는다
  useEffect(() => {
    if (visible && stale.current) {
      stale.current = false;
      fetchNow();
    }
  }, [visible, fetchNow]);

  useLiveMessage((m) => {
    const o = optsRef.current;
    if (keyRef.current === null || o.projectId === null) {
      return;
    }
    if (m.type === 'record' && m.projectId === o.projectId && o.kinds?.includes(m.kind)) {
      schedule();
    } else if (m.type === 'job' && m.job.projectId === o.projectId && (o.jobKinds as readonly string[] | undefined)?.includes(m.job.kind)) {
      schedule();
    } else if (o.match?.(m)) {
      schedule();
    }
  });

  useReconnect(() => {
    if (keyRef.current !== null) {
      schedule();
    }
  });

  const mutate = useCallback((fn: (d: T) => T) => {
    setData((d) => (d === null ? d : fn(d)));
  }, []);

  return { data, error, loading, reload, mutate };
}

/** 일정 간격으로 다시 그린다(도는 작업의 걸린 시간). `on` 이 아니면 쉬다. */
export function useNow(intervalMs: number, on = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) {
      return;
    }
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs, on]);
  return now;
}
