import { createMaintain } from '@forgestead/ui/maintain/store.ts';

import { api } from '../lib/api.ts';
import { onServerEvent } from '../lib/events.ts';
import { KEYS, readText, writeText } from '../lib/storage.ts';
import { confirmAsk } from '../ui/confirm.tsx';
import { toast } from '../ui/toast.tsx';

const NAMES = { thread: KEYS.maintainThread, model: KEYS.maintainModel, reopen: KEYS.maintainReopen } as const;

/** 「플랫폼 관리」 창(함께 쓰는 부품)을 이 화면의 API, 실시간 알림, 저장소, 확인 창에 잇는다. */
export const maintain = createMaintain({
  api: { ...api.maintain, restart: api.restart, startedAt: async () => (await api.status()).startedAt },
  listen: ({ change, reconnect }) =>
    onServerEvent((e) => {
      if (e.type === 'reconnect') {
        reconnect();
      } else if (e.type === 'maintain') {
        change?.(e.change);
      }
    }),
  read: (key) => readText(NAMES[key]),
  write: (key, value) => writeText(NAMES[key], value),
  confirm: (ask) => confirmAsk(ask.title, ask.body, ask.ok, ask.danger ? 'danger' : 'plain'),
  refuse: (text) => toast(text, 'err'),
});
