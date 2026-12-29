import type { PlanRow, PlanView } from '@api/plan.ts';
import { useEffect, useRef, useState } from 'react';

import { api } from '../../lib/api.ts';

/** 보고 있는 계획의 상세. 고를 때, 그리고 목록을 다시 읽을 때(`rows`) 함께 읽는다. */
export function usePlan(id: number | null, rows: readonly PlanRow[]) {
  const [got, setGot] = useState<{ readonly id: number; readonly plan: PlanView | null } | null>(null);
  const seq = useRef(0);
  const reload = async (): Promise<void> => {
    const my = ++seq.current;
    if (id === null) {
      return;
    }
    try {
      const plan = await api.plans.view(id);
      if (my === seq.current) {
        setGot({ id, plan });
      }
    } catch {
      // 목록을 다음에 읽을 때 다시
    }
  };
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 계획이나 목록이 바뀔 때만
  }, [id, rows]);
  const mine = got !== null && got.id === id ? got : null;
  return { data: mine?.plan ?? null, missing: mine !== null && mine.plan === null, reload };
}
