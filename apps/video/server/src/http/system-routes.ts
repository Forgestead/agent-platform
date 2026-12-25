import { queueView } from '@forgestead/agent-core/jobs/views.ts';
import type { Hono } from 'hono';

import type { SystemStatus } from '../api/types.ts';
import type { Services } from '../boot/services.ts';
import { BRIEF_MAX_BYTES, MATERIAL_MAX_BYTES } from '../upload/check.ts';

/** 시스템 상태(버전, 홈, 모델, 작업 줄, 올리기 상한). */
export function systemRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    app.get('/api/system/status', (c) => {
      const body: SystemStatus = {
        version: s.config.version,
        home: s.config.home,
        model: s.config.model,
        effort: s.config.effort,
        queue: queueView(s.queue.status()),
        hold: s.pace.hold()?.text ?? s.waiting(),
        startedAt: s.program.startedAt,
        limits: { materialMaxBytes: MATERIAL_MAX_BYTES, briefMaxBytes: BRIEF_MAX_BYTES },
      };
      return c.json(body);
    });
  };
}
