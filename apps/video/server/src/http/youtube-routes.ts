import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import { PRIVACIES, THUMBNAIL_MAX_BYTES, YT_DESCRIPTION_MAX_BYTES } from '../api/lecture.ts';
import type { Services } from '../boot/services.ts';
import { jobView } from '../jobs/views.ts';
import type { Publication } from '../lecture/episode-records.ts';
import { TransitionError } from '../stage/machine.ts';
import { channelVideos } from '../youtube/channel.ts';
import {
  directPerformance,
  directThumbnail,
  directUploads,
  directVideoId,
  scheduleDirect,
  setDirectPrivacy,
} from '../youtube/direct-videos.ts';
import { replaceThumbnail, scheduleEpisode, setEpisodePrivacy, updateEpisodeText, updateText } from '../youtube/episode-actions.ts';
import { removeDirectVideo, removeEpisodeVideo } from '../youtube/remove-video.ts';
import { checkContentLength, jsonBody } from './respond.ts';

/** `Date` 가 담는 가장 먼 시각. */
const MAX_DATE_MS = 8.64e15;
const PRIVACY = z.object({ privacy: z.enum(PRIVACIES) });
const SCHEDULE = z.object({ publishAt: z.number().int().positive().max(MAX_DATE_MS).nullable() });
const TEXT = z.object({ title: z.string().max(400), description: z.string().max(YT_DESCRIPTION_MAX_BYTES * 2) });

/** 썸네일 그림을 받은 요청의 본문. */
export async function thumbnailBody(req: Request): Promise<{ readonly bytes: Uint8Array; readonly type: string }> {
  checkContentLength(req, THUMBNAIL_MAX_BYTES, '썸네일은 2MB 까지입니다.');
  const type = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  return { bytes: new Uint8Array(await req.arrayBuffer()), type };
}

/**
 * 유튜브 라우트: 연결(OAuth 루프백 받기), 편 올리기, 공개 범위와 예약, 성과, 제목과 설명, 썸네일, 삭제, 통계.
 * 공개 범위, 글, 썸네일 고치기와 영상 삭제는 화면에서 보낸 요청만 받는다(core `fromPage`).
 */
export function youtubeRoutes(s: Services): (app: Hono) => void {
  const deps = { config: s.config, projects: s.projects, episodes: s.episodes, youtube: s.youtube };
  const pageOnly = (req: Request) => {
    if (!fromPage(req)) {
      throw new TransitionError('이 요청은 화면에서만 보낼 수 있습니다.');
    }
  };
  const sync = (id: number, now: Publication) => s.episodes.publicationChanged(id, now);
  return (app) => {
    app.get('/api/youtube', (c) => {
      // 끊긴 것은 물어봐야 안다. 답은 기다리지 않고, 끊겼으면 기록 알림으로 화면이 다시 읽는다
      void s.youtube.check();
      return c.json(s.youtube.status());
    });
    app.post('/api/youtube/connect', (c) => {
      pageOnly(c.req.raw);
      return c.json({ url: s.youtube.startConnect() });
    });
    // Google 동의 화면이 돌아오는 곳(브라우저가 연다). state 가 맞아야 저장한다
    app.get('/api/youtube/callback', async (c) => {
      const error = c.req.query('error');
      const code = c.req.query('code');
      const state = c.req.query('state');
      if (error !== undefined || code === undefined || state === undefined) {
        return c.html(resultPage(false, error === 'access_denied' ? '연결을 취소했습니다.' : '연결하지 못했습니다.'), 400);
      }
      try {
        const status = await s.youtube.finishConnect(code, state);
        return c.html(resultPage(true, `유튜브 채널 「${status.channelTitle ?? ''}」을 연결했습니다.`));
      } catch (err) {
        return c.html(resultPage(false, err instanceof Error ? err.message : '연결하지 못했습니다.'), 400);
      }
    });
    app.delete('/api/youtube', async (c) => {
      pageOnly(c.req.raw);
      await s.youtube.disconnect();
      return c.json(s.youtube.status());
    });

    app.post('/api/episodes/:id/upload', (c) => c.json(jobView(s.episodes.upload(pathId(c.req.param('id'))))));
    app.put('/api/episodes/:id/privacy', async (c) => {
      pageOnly(c.req.raw);
      const id = pathId(c.req.param('id'));
      const { privacy } = await jsonBody(c.req.raw, PRIVACY);
      await setEpisodePrivacy(deps, id, privacy);
      return c.json(s.episodes.view(s.episodes.get(id)));
    });
    app.put('/api/episodes/:id/schedule', async (c) => {
      pageOnly(c.req.raw);
      const id = pathId(c.req.param('id'));
      const { publishAt } = await jsonBody(c.req.raw, SCHEDULE);
      await scheduleEpisode(deps, id, publishAt === null ? null : new Date(publishAt));
      return c.json(s.episodes.view(s.episodes.get(id)));
    });
    app.get('/api/episodes/:id/performance', async (c) => c.json(await s.performance.read(pathId(c.req.param('id')))));
    app.get('/api/episodes/:id/youtube-text', async (c) => {
      const row = s.episodes.uploadedRow(pathId(c.req.param('id')));
      return c.json(await s.youtube.api().snippetOf(row.youtubeId));
    });
    app.put('/api/episodes/:id/youtube-text', async (c) => {
      pageOnly(c.req.raw);
      const { title, description } = await jsonBody(c.req.raw, TEXT);
      return c.json(await updateEpisodeText(deps, pathId(c.req.param('id')), title, description));
    });
    app.put('/api/episodes/:id/thumbnail', async (c) => {
      pageOnly(c.req.raw);
      const id = pathId(c.req.param('id'));
      const { bytes, type } = await thumbnailBody(c.req.raw);
      const error = await replaceThumbnail(deps, id, bytes, type);
      return c.json({ error, episode: s.episodes.view(s.episodes.get(id)) });
    });
    app.delete('/api/episodes/:id/youtube', async (c) => {
      pageOnly(c.req.raw);
      return c.json(await removeEpisodeVideo(deps, pathId(c.req.param('id'))));
    });
    app.get('/api/projects/:id/youtube/stats', async (c) => {
      const id = pathId(c.req.param('id'));
      return c.json(await s.youtube.stats(s.episodes.list(id), sync));
    });

    // 채널 화면: 모든 프로젝트에서 업로드한 영상. 목록은 기록만 읽어 연결이 없어도 보인다
    app.get('/api/channel', (c) => c.json(channelVideos(s)));
    app.get('/api/channel/stats', async (c) => c.json(await s.youtube.stats(s.episodes.uploadedList(), sync)));

    // 이 플랫폼을 거치지 않고 유튜브에 올린 영상. 주소의 꼴과 본문은 위 `/api/episodes/:id/…` 와 같다
    app.get('/api/channel/uploads', async (c) => c.json(await directUploads(deps)));
    app.put('/api/channel/videos/:videoId/privacy', async (c) => {
      pageOnly(c.req.raw);
      const { privacy } = await jsonBody(c.req.raw, PRIVACY);
      await setDirectPrivacy(deps, directVideoId(deps, c.req.param('videoId')), privacy);
      return c.json({ ok: true });
    });
    app.put('/api/channel/videos/:videoId/schedule', async (c) => {
      pageOnly(c.req.raw);
      const { publishAt } = await jsonBody(c.req.raw, SCHEDULE);
      await scheduleDirect(deps, directVideoId(deps, c.req.param('videoId')), publishAt === null ? null : new Date(publishAt));
      return c.json({ ok: true });
    });
    app.get('/api/channel/videos/:videoId/performance', async (c) =>
      c.json(await directPerformance(deps, directVideoId(deps, c.req.param('videoId')))),
    );
    app.get('/api/channel/videos/:videoId/youtube-text', async (c) =>
      c.json(await s.youtube.api().snippetOf(directVideoId(deps, c.req.param('videoId')))),
    );
    app.put('/api/channel/videos/:videoId/youtube-text', async (c) => {
      pageOnly(c.req.raw);
      const { title, description } = await jsonBody(c.req.raw, TEXT);
      return c.json(await updateText(s.youtube, directVideoId(deps, c.req.param('videoId')), title, description));
    });
    app.put('/api/channel/videos/:videoId/thumbnail', async (c) => {
      pageOnly(c.req.raw);
      const { bytes, type } = await thumbnailBody(c.req.raw);
      return c.json({ error: await directThumbnail(deps, directVideoId(deps, c.req.param('videoId')), bytes, type) });
    });
    app.delete('/api/channel/videos/:videoId/youtube', async (c) => {
      pageOnly(c.req.raw);
      return c.json(await removeDirectVideo(deps, directVideoId(deps, c.req.param('videoId'))));
    });
  };
}

function resultPage(ok: boolean, message: string): string {
  const text = message.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>Video Agent 유튜브 연결</title></head>
<body style="font-family:sans-serif;max-width:560px;margin:60px auto;line-height:1.6">
<h1>${ok ? '연결했습니다' : '연결하지 못했습니다'}</h1>
<p>${text}</p>
<p>이 창을 닫고 Video Agent 화면으로 돌아가세요. <a href="/">화면 열기</a></p>
</body></html>
`;
}
