import { pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';

import type { PaperWatchView } from '../api/views.ts';
import type { Services } from '../boot/services.ts';
import { bool, jsonBody, text, texts } from './body.ts';

/** 새 논문 자동 검색의 설정과 지난 결과. */
export function watchRoutes(app: Hono, s: Services): void {
  app.get('/api/projects/:id/paper-watch', (c) => c.json<PaperWatchView>(s.watch.view(pathId(c.req.param('id')))));

  app.put('/api/projects/:id/paper-watch', async (c) => {
    const body = await jsonBody(c);
    return c.json<PaperWatchView>(
      s.watch.save(pathId(c.req.param('id')), {
        keywords: texts(body, 'keywords'),
        days: texts(body, 'days'),
        runAt: text(body, 'runAt'),
        enabled: bool(body, 'enabled'),
      }),
    );
  });
}
