import type { Env, Hono } from 'hono';

import type { MaintainService } from '../maintain/service.ts';
import { InputError } from '../platform/input-error.ts';
import { Params, pathId } from './params.ts';

/**
 * 「플랫폼 관리」 창의 라우트. 요청이 플랫폼 소스를 고치는 세션으로 이어지므로 접근 보호(`checkAccess`) 뒤에만 단다.
 * 오류는 던진다: 제품의 오류 처리기(`respond.ts` 의 `errorResponse`)가 400, 404, 409 로 바꾼다.
 */
export function maintainRoutes<E extends Env>(app: Hono<E>, maintain: MaintainService): void {
  app.get('/api/maintain', async (c) => c.json(maintain.overview((await Params.of(c.req.raw)).int('limit', 30))));
  app.get('/api/maintain/status', async (c) => c.json(await maintain.status()));
  app.get('/api/maintain/threads/:id', (c) => c.json(maintain.thread(pathId(c.req.param('id')))));

  /** 접수(202). 본문은 `MaintainSubmitBody`. */
  app.post('/api/maintain', async (c) => {
    const body = await readBody(c.req.raw);
    return c.json(maintain.submit(body.question, body.threadId, body.model), 202);
  });

  app.post('/api/maintain/push', async (c) => c.json(await maintain.push()));
  app.post('/api/maintain/:id/abort', (c) => c.json(maintain.abort(pathId(c.req.param('id')))));
}

async function readBody(req: Request): Promise<{ question: string; threadId: number | null; model: string | null }> {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const { question, threadId = null, model = null } = body !== null && typeof body === 'object' ? body : {};
  if (typeof question !== 'string') {
    throw new InputError('요청을 입력하세요.');
  }
  if (threadId !== null && !(Number.isSafeInteger(threadId) && (threadId as number) > 0)) {
    throw new InputError('threadId 는 양의 정수여야 합니다.');
  }
  if (model !== null && typeof model !== 'string') {
    throw new InputError('model 은 글이어야 합니다.');
  }
  return { question, threadId: threadId as number | null, model: model === '' ? null : model };
}
