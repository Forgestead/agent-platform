import { useCallback, useEffect, useRef, useState } from 'react';

import { errorText, HubRequestError } from './hub.ts';

export interface Polled<T> {
  readonly data: T | null;
  readonly error: string | null;
  /** 바로 다시 읽는다(요청을 보낸 뒤) */
  readonly reload: () => Promise<void>;
}

/**
 * 읽고, 화면이 보이는 동안 다시 읽는다. `every` 는 다음 읽기까지의 밀리초(받은 값으로 정할 수 있다, null 이면 그만).
 * `key` 가 바뀌면 처음부터 다시 읽는다. 읽지 못하면 앞 값을 둔 채 오류만 알린다.
 */
export function usePoll<T>(key: string, load: () => Promise<T>, every: number | null | ((data: T | null) => number | null)): Polled<T> {
  const [state, setState] = useState<{ readonly key: string; readonly data: T | null; readonly error: string | null }>({
    key,
    data: null,
    error: null,
  });
  const latest = useRef({ load, every });
  latest.current = { load, every };
  const again = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let data: T | null = null;
    let turn = 0;
    const plan = (): void => {
      clearTimeout(timer);
      const { every: e } = latest.current;
      const ms = typeof e === 'function' ? e(data) : e;
      if (!stopped && ms !== null && document.visibilityState === 'visible') {
        timer = setTimeout(() => void tick(), ms);
      }
    };
    const tick = async (): Promise<void> => {
      clearTimeout(timer);
      const mine = ++turn;
      try {
        const next = await latest.current.load();
        // 뒤에 시작한 읽기가 있으면 그 결과를 쓴다
        if (stopped || mine !== turn) {
          return;
        }
        data = next;
        setState({ key, data, error: null });
      } catch (e) {
        if (stopped || mine !== turn) {
          return;
        }
        if (e instanceof HubRequestError && e.status === 404) {
          data = null;
        }
        setState({ key, data, error: errorText(e) });
      }
      plan();
    };
    const visible = (): void => {
      if (document.visibilityState === 'visible') {
        void tick();
      } else {
        clearTimeout(timer);
      }
    };
    again.current = tick;
    document.addEventListener('visibilitychange', visible);
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [key]);

  const reload = useCallback(() => again.current(), []);
  // 주소가 막 바뀐 첫 그림에는 앞 화면의 값을 보이지 않는다
  return state.key === key ? { data: state.data, error: state.error, reload } : { data: null, error: null, reload };
}
