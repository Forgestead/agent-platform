import { isWindows } from '@forgestead/agent-core/platform/os.ts';
import type { Hono } from 'hono';

import type { SystemView } from '../api/views.ts';
import { APP_NAME } from '../app-info.ts';
import type { Services } from '../boot/services.ts';

/** 시스템 상태(버전, 운영체제, 모델, 「실행」과 실험 실행을 쓸 수 없는 까닭). */
export function systemRoutes(app: Hono, s: Services): void {
  app.get('/api/system/status', (c) =>
    c.json<SystemView>({
      name: APP_NAME,
      version: s.config.version,
      os: isWindows() ? 'windows' : process.platform,
      expRunBlocked: s.experiments.runBlockedReason(),
      chatRunBlocked: s.experiments.chatRunBlockedReason(),
      model: s.config.model,
      startedAt: s.program.startedAt,
    }),
  );
}
