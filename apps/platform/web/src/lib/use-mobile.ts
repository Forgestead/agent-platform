import type { MobileStatus } from '@api/mobile.ts';
import { useCallback, useEffect, useState } from 'react';

import { api } from './api.ts';

/** 폰이 등록을 청하는 것을 알아채야 해서 화면이 보이는 동안 자주 읽는다 */
const EVERY_MS = 2_000;

export function useMobile(): { readonly status: MobileStatus | null; readonly error: string | null; readonly reload: () => Promise<void> } {
  const [status, setStatus] = useState<MobileStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setStatus(await api.mobile.status());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void reload();
    const timer = setInterval(() => {
      if (!document.hidden) {
        void reload();
      }
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [reload]);
  return { status, error, reload };
}
