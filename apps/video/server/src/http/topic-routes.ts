import { pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import { TOPIC_HINT_MAX_CHARS } from '../api/topic.ts';
import type { Services } from '../boot/services.ts';
import { jobView } from '../jobs/views.ts';
import { jsonBody } from './respond.ts';

const TOPIC = z.object({ title: z.string(), note: z.string().default('') });

const HINT = z.object({ hint: z.string().max(TOPIC_HINT_MAX_CHARS).default('') });

/** 주제 후보 라우트. 후보를 프로젝트로 만드는 것은 `POST /api/projects` 의 `topicId` 다. */
export function topicRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    app.get('/api/topics', (c) => c.json(s.topics.list().map((t) => s.topics.view(t))));
    app.post('/api/topics', async (c) => c.json(s.topics.view(s.topics.add(await jsonBody(c.req.raw, TOPIC), 'PERSON')), 201));
    app.post('/api/topics/suggest', async (c) => c.json(jobView(s.topics.suggest((await jsonBody(c.req.raw, HINT)).hint))));
    app.put('/api/topics/:id', async (c) =>
      c.json(s.topics.view(s.topics.update(pathId(c.req.param('id')), await jsonBody(c.req.raw, TOPIC)))),
    );
    app.delete('/api/topics/:id', (c) => {
      s.topics.remove(pathId(c.req.param('id')));
      return c.json({ ok: true });
    });
  };
}
