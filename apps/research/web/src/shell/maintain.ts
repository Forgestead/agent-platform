import { createMaintain } from '@forgestead/ui/maintain/store.ts';

import { api } from '../lib/api.ts';
import { onLive, onReconnect } from '../lib/events.ts';
import { KEYS, readText, writeText } from '../lib/storage.ts';
import { confirmAsk } from '../ui/Modal.tsx';
import { toast } from '../ui/toast.tsx';

const NAMES = { thread: KEYS.maintainThread, model: KEYS.maintainModel, reopen: KEYS.maintainReopen } as const;

/** 「플랫폼 관리」 창(함께 쓰는 부품)을 이 화면의 API, 실시간 알림, 저장소, 확인 창에 잇는다. */
export const maintain = createMaintain({
  api: { ...api.maintain, restart: api.restart, startedAt: async () => (await api.system()).startedAt },
  listen: ({ change, reconnect }) => {
    const offLive = onLive((m) => {
      if (m.type === 'maintain') {
        change?.(m.change);
      }
    });
    const offReconnect = onReconnect(reconnect);
    return () => {
      offLive();
      offReconnect();
    };
  },
  read: (key) => readText(NAMES[key]),
  write: (key, value) => writeText(NAMES[key], value),
  confirm: confirmAsk,
  refuse: (text) => toast(text, 'warn'),
});
