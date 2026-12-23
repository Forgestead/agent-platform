import { useState } from 'react';

import { refresh } from '../lib/store.ts';

/** 누른 일이 끝날 때까지 단추를 잠그고, 실패한 까닭을 쥔다. 누르자마자 바뀐 상태(켜는 중)도 보이게 바로 다시 읽는다. */
export function useAction(reload: () => Promise<unknown> = refresh): {
  readonly busy: boolean;
  readonly error: string | null;
  readonly run: (work: () => Promise<unknown>) => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<unknown>): void => {
    setBusy(true);
    setError(null);
    const done = work();
    void reload();
    done
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => void reload().then(() => setBusy(false)));
  };
  return { busy, error, run };
}
