import { ParamError, pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import { OWN_VIDEO_CHUNK_BYTES } from '../api/limits.ts';
import { PRODUCTIONS } from '../api/stage-data.ts';
import type { Services } from '../boot/services.ts';
import { jobView } from '../jobs/views.ts';
import { chooseProduction } from '../lecture/production.ts';
import { megabytes } from '../upload/check.ts';
import { checkContentLength, jsonBody } from './respond.ts';

const PRODUCTION = z.object({ production: z.enum(PRODUCTIONS) });
const CLOSED = z.object({ closed: z.boolean() });
const OWN_VIDEO = z.object({
  episodeId: z.union([z.number().int().positive(), z.literal('new')]).nullable(),
  name: z.string().max(400),
  size: z.number().int().min(0),
});

/** 제작 단계 라우트: 제작 방식 고르기, 업로드 없이 마치기, 사람이 만든 완성 영상 넣기. */
export function productionRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    app.put('/api/projects/:id/production', async (c) => {
      const id = pathId(c.req.param('id'));
      const job = chooseProduction(s, id, (await jsonBody(c.req.raw, PRODUCTION)).production);
      return c.json({ job: job === null ? null : jobView(job) });
    });
    app.put('/api/projects/:id/closed', async (c) => {
      s.projects.setClosed(pathId(c.req.param('id')), (await jsonBody(c.req.raw, CLOSED)).closed);
      return c.json({ ok: true });
    });

    // 완성 영상: 시작 -> 조각들(PUT, 본문 그대로) -> 마무리
    app.post('/api/projects/:id/own-video', async (c) => {
      const id = pathId(c.req.param('id'));
      return c.json(s.ownVideos.start(id, await jsonBody(c.req.raw, OWN_VIDEO)), 201);
    });
    app.put('/api/own-videos/:upload', async (c) => {
      const offset = Number(c.req.query('offset') ?? '');
      if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new ParamError('offset 은 0 이상의 정수입니다.');
      }
      checkContentLength(c.req.raw, OWN_VIDEO_CHUNK_BYTES, `조각은 ${megabytes(OWN_VIDEO_CHUNK_BYTES)}까지입니다.`);
      return c.json({ received: await s.ownVideos.append(c.req.param('upload'), offset, new Uint8Array(await c.req.arrayBuffer())) });
    });
    app.post('/api/own-videos/:upload/finish', async (c) => {
      const id = await s.ownVideos.finish(c.req.param('upload'));
      return c.json(s.episodes.view(s.episodes.get(id)));
    });
    app.delete('/api/own-videos/:upload', (c) => {
      s.ownVideos.cancel(c.req.param('upload'));
      return c.json({ ok: true });
    });
  };
}
