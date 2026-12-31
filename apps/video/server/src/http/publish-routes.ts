import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import { YT_TITLE_MAX } from '../api/lecture.ts';
import { KIT_CHOICES, KIT_DESCRIPTION_MAX, KIT_PARTS } from '../api/publish-kit.ts';
import { SHORT_SAY_MAX, SHORT_TITLES } from '../api/short.ts';
import type { Services } from '../boot/services.ts';
import { jobView } from '../jobs/views.ts';
import { patchKit, redrawThumbnail, setKitImage } from '../publish/kit-actions.ts';
import { patchShort, rewordShort } from '../publish/short-actions.ts';
import { TransitionError } from '../stage/machine.ts';
import { applyThumbnail, checkThumbnail } from '../youtube/episode-actions.ts';
import { jsonBody } from './respond.ts';
import { thumbnailBody } from './youtube-routes.ts';

const PART = z.object({ part: z.enum(KIT_PARTS).default('all') });
const PATCH = z.object({
  thumbnail: z.number().int().min(0).nullable().optional(),
  title: z.number().int().min(0).optional(),
  titles: z
    .array(z.string().max(YT_TITLE_MAX * 4))
    .max(KIT_CHOICES)
    .optional(),
  description: z
    .string()
    .max(KIT_DESCRIPTION_MAX * 4)
    .optional(),
  tags: z.array(z.string().max(200)).max(50).optional(),
});
const SHORT = z.object({
  use: z.boolean().optional(),
  title: z.number().int().min(0).optional(),
  titles: z
    .array(z.string().max(YT_TITLE_MAX * 4))
    .max(SHORT_TITLES)
    .optional(),
});
const SAYS = z.object({ says: z.array(z.string().max(SHORT_SAY_MAX * 4)).max(40) });
const DESIGN = z.object({ text: z.string().max(200), sceneId: z.string().max(80), beat: z.number().int().min(1) });

/** 공개 준비 라우트: 후보 만들기, 고르기와 고치기, 썸네일 다시 그리기와 직접 넣기, 거절된 썸네일 다시 넣기, 쇼츠. */
export function publishRoutes(s: Services): (app: Hono) => void {
  const deps = { config: s.config, projects: s.projects, episodes: s.episodes, renderThumbnails: s.renderThumbnails };
  const view = (id: number) => s.episodes.view(s.episodes.get(id));
  return (app) => {
    app.post('/api/episodes/:id/kit', async (c) => {
      const { part } = await jsonBody(c.req.raw, PART);
      return c.json(jobView(s.episodes.prepare(pathId(c.req.param('id')), { part })), 202);
    });
    app.put('/api/episodes/:id/kit', async (c) => {
      const id = pathId(c.req.param('id'));
      patchKit(deps, id, await jsonBody(c.req.raw, PATCH));
      return c.json(view(id));
    });
    app.put('/api/episodes/:id/kit/thumbnails/:index', async (c) => {
      const id = pathId(c.req.param('id'));
      // 차례는 0부터라 `pathId` 를 쓰지 않는다. 숫자가 아니면 그런 후보가 없다
      await redrawThumbnail(deps, id, Number(c.req.param('index')), await jsonBody(c.req.raw, DESIGN));
      return c.json(view(id));
    });
    app.put('/api/episodes/:id/kit/image', async (c) => {
      const id = pathId(c.req.param('id'));
      const { bytes, type } = await thumbnailBody(c.req.raw);
      checkThumbnail(bytes, type);
      await setKitImage(deps, id, bytes, type);
      return c.json(view(id));
    });
    app.post('/api/episodes/:id/short', (c) => c.json(jobView(s.episodes.makeShort(pathId(c.req.param('id')))), 202));
    app.put('/api/episodes/:id/short', async (c) => {
      const id = pathId(c.req.param('id'));
      patchShort(s.episodes, id, await jsonBody(c.req.raw, SHORT));
      return c.json(view(id));
    });
    app.put('/api/episodes/:id/short/says', async (c) => {
      const { says } = await jsonBody(c.req.raw, SAYS);
      return c.json(jobView(rewordShort(s, pathId(c.req.param('id')), says)), 202);
    });
    app.post('/api/episodes/:id/short/upload', (c) => c.json(jobView(s.episodes.uploadShort(pathId(c.req.param('id')))), 202));
    app.post('/api/episodes/:id/thumbnail/apply', async (c) => {
      if (!fromPage(c.req.raw)) {
        throw new TransitionError('이 요청은 화면에서만 보낼 수 있습니다.');
      }
      const id = pathId(c.req.param('id'));
      const error = await applyThumbnail({ ...deps, youtube: s.youtube }, id);
      return c.json({ error, episode: view(id) });
    });
  };
}
