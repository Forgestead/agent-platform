import { applyMaintainChange, type MaintainChange, type MaintainThread } from '@forgestead/agent-core/api/maintain.ts';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { MaintainHost } from './store.ts';

/**
 * 「플랫폼 관리」 창이 보는 대화 하나. 고를 때 전부 읽고 그 뒤로는 실시간 알림을 반영한다. 읽는 동안 온 알림은 모아 두었다가
 * 읽은 것 위에 반영한다. `onError` 는 읽지 못했을 때 부른다.
 */
export function useMaintainThread(host: MaintainHost, onError: (e: unknown) => void) {
  const [id, setId] = useState<number | null>(null);
  const [thread, setThread] = useState<MaintainThread | null>(null);
  const wanted = useRef<number | null>(null);
  const waiting = useRef<MaintainChange[]>([]);
  const failed = useRef(onError);
  failed.current = onError;

  const load = useCallback(
    async (next: number) => {
      waiting.current = [];
      try {
        const read = await host.api.thread(next);
        if (wanted.current === next) {
          setThread(waiting.current.reduce(applyMaintainChange, read));
        }
      } catch (e) {
        if (wanted.current === next) {
          failed.current(e);
        }
      }
    },
    [host],
  );

  const select = useCallback(
    (next: number | null) => {
      wanted.current = next;
      setId(next);
      setThread(null);
      if (next !== null) {
        void load(next);
      }
    },
    [load],
  );

  useEffect(
    () =>
      host.listen({
        change: (change) => {
          waiting.current.push(change);
          setThread((t) => (t === null ? t : applyMaintainChange(t, change)));
        },
        // 끊긴 사이 놓친 것을 다시 읽는다
        reconnect: () => {
          if (wanted.current !== null) {
            void load(wanted.current);
          }
        },
      }),
    [host, load],
  );

  return { id, thread, select };
}
