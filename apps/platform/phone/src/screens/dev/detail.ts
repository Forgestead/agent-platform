import { useCallback } from 'react';

import { useHub } from '../../ui/hub-context.tsx';

/** 활동 기록 한 줄의 본문을 따로 읽는다(dev 의 목록에는 본문이 없다). */
export function useDevDetail(): (id: number) => Promise<string> {
  const hub = useHub();
  return useCallback(
    async (id) => (await hub.get<{ readonly detail: string | null } | null>('dev', `/api/agent/events/${id}`))?.detail ?? '(본문 없음)',
    [hub],
  );
}
