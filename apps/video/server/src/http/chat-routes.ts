import { pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import { PROJECT_SCREENS } from '../api/screens.ts';
import type { Services } from '../boot/services.ts';
import { jsonBody } from './respond.ts';

const MESSAGE = z.object({ message: z.string(), screen: z.enum(PROJECT_SCREENS).nullable().optional() });

/** 프로젝트 채팅. 주소와 응답의 앞쪽 칸은 research 와 같다. 도는 답을 멈추는 것은 `POST /api/jobs/:id/abort` 다. */
export function chatRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    // 차례들(오래된 것부터)
    app.get('/api/projects/:id/chat', (c) => c.json(s.chat.turns(pathId(c.req.param('id')))));
    app.post('/api/projects/:id/chat', async (c) => {
      const { message, screen } = await jsonBody(c.req.raw, MESSAGE);
      return c.json(s.chat.turn(s.chat.send(pathId(c.req.param('id')), message, { screen: screen ?? null })), 202);
    });
    // 새 대화: 다음 글부터 새 세션(지난 글은 남는다)
    app.post('/api/projects/:id/chat/reset', (c) => {
      s.chat.reset(pathId(c.req.param('id')));
      return c.json({ ok: true });
    });
    // 「작업이 끝나면 이어서」를 그만둔다
    app.post('/api/projects/:id/chat/:jobId/cancel-wait', (c) => {
      s.chat.cancelWait(pathId(c.req.param('id')), pathId(c.req.param('jobId'), 'jobId'));
      return c.json({ ok: true });
    });
  };
}
