import { useCallback, useEffect, useState } from 'react';

export interface Polled<T> {
  readonly value: T | null;
  readonly error: string | null;
  readonly reload: () => Promise<void>;
}

/** 화면이 보이는 동안 `everyMs` 마다 다시 읽는다. `read` 는 렌더마다 같은 함수여야 한다. */
export function usePolled<T>(read: () => Promise<T>, everyMs: number): Polled<T> {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setValue(await read());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [read]);
  useEffect(() => {
    void reload();
    const timer = setInterval(() => {
      if (!document.hidden) {
        void reload();
      }
    }, everyMs);
    return () => clearInterval(timer);
  }, [reload, everyMs]);
  return { value, error, reload };
}
