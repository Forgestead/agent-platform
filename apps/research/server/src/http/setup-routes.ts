import { pathId } from '@forgestead/agent-core/http/params.ts';
import type { Context, Hono } from 'hono';

import { BRIEF_KEYS } from '../api/setup.ts';
import type { Services } from '../boot/services.ts';
import { jsonBody, optionalText, text } from './body.ts';

/** 「새 연구 시작하기」. 바꾸는 요청은 모두 바뀐 진행(`SetupView`)을 돌려준다. 주장을 고르는 길은 `PUT …/claim` 하나다. */
export function setupRoutes(app: Hono, s: Services): void {
  const base = '/api/projects/:id/setup';
  const id = (c: Context) => pathId(c.req.param('id'));
  const view = async (c: Context, projectId: number, status: 200 | 201 | 202 = 200) =>
    c.json({ setup: await s.setupFlow.view(projectId) }, status);

  app.get(base, (c) => view(c, id(c)));
  app.post(base, (c) => {
    s.setupFlow.start(id(c));
    return view(c, id(c), 201);
  });
  app.delete(base, (c) => {
    s.setupFlow.cancel(id(c));
    return view(c, id(c));
  });
  app.put(`${base}/brief`, async (c) => {
    const body = await jsonBody(c);
    s.setupFlow.brief(id(c), Object.fromEntries(BRIEF_KEYS.map((k) => [k, optionalText(body, k) ?? ''])));
    return view(c, id(c), 202);
  });
  app.post(`${base}/claims`, async (c) => {
    s.setupFlow.claims(id(c), optionalText(await jsonBody(c), 'feedback') ?? '');
    return view(c, id(c), 202);
  });
  app.put(`${base}/claim`, async (c) => {
    s.setupFlow.choose(id(c), text(await jsonBody(c), 'claim'));
    return view(c, id(c), 202);
  });
  app.delete(`${base}/claim`, (c) => {
    s.setupFlow.unchoose(id(c));
    return view(c, id(c));
  });
  app.post(`${base}/draft`, async (c) => {
    s.setupFlow.draft(id(c), optionalText(await jsonBody(c), 'feedback') ?? '');
    return view(c, id(c), 202);
  });
  /** 끝내지 못한 반대 검토를 다시 한다. */
  app.post(`${base}/review`, (c) => {
    s.setupReview.again(id(c));
    return view(c, id(c), 202);
  });
  app.post(`${base}/build`, async (c) => {
    await s.setupFlow.build(id(c));
    return view(c, id(c));
  });
  app.post(`${base}/publish`, async (c) => {
    await s.setupFlow.publish(id(c), optionalText(await jsonBody(c), 'name') ?? '');
    return view(c, id(c));
  });
}
