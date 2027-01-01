import { pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import type { LectureSettings } from '../api/lecture.ts';
import { type LectureView, playlistName, type PlaylistView } from '../api/playlist.ts';
import { EXPERIENCE_MAX } from '../api/story.ts';
import type { Services } from '../boot/services.ts';
import type { ProjectRow } from '../db/schema.ts';
import { activeJobsOf, jobView } from '../jobs/views.ts';
import { FINDINGS } from '../tools/check-tools.ts';
import { playlistRenamed } from '../youtube/rename-playlist.ts';
import { jsonBody } from './respond.ts';

const SETTINGS = z.object({
  approveTopics: z.boolean().optional(),
  approveScripts: z.boolean().optional(),
  checkContent: z.boolean().optional(),
  checkVideo: z.boolean().optional(),
  autoUpload: z.boolean().optional(),
  approvePublish: z.boolean().optional(),
  makeShorts: z.boolean().optional(),
  // 빈 글이면 프로젝트 이름을 쓴다(null)
  course: z
    .string()
    .max(100)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v.trim() === '' ? null : v.trim())),
});

const EXPERIENCE = z.object({
  text: z
    .string()
    .trim()
    .max(EXPERIENCE_MAX)
    .transform((v) => (v === '' ? null : v)),
});

const ids = z.array(z.number().int().positive()).max(200);
const NEW_GROUP = z.object({ name: z.string(), assetIds: ids.default([]) });
const NAME = z.object({ name: z.string() });
// `existing` 은 묶음 없이 올려 둔 자료를 이 묶음에 넣는다
const SPLIT = z.object({ assetIds: ids.default([]), existing: ids.default([]) });
const PICK = z.object({ episodeIds: ids });
const TOPIC = z.object({ topic: z.string() });

/** 재생목록의 이름과 유튜브 주소, 추천받은 이름. */
function playlistView(s: Services, id: number): PlaylistView {
  const row = s.projects.get(id);
  const name = playlistName(row);
  return {
    name,
    url: s.youtube.playlistUrls().get(name) ?? null,
    ideas: row.nameIdeas ?? [],
    suggesting: activeJobsOf(s.jobs, id).some((j) => j.kind === 'NAMES'),
  };
}

function settingsOf(row: ProjectRow): LectureSettings {
  return {
    approveTopics: row.approveTopics,
    approveScripts: row.approveScripts,
    checkContent: row.checkContent,
    checkVideo: row.checkVideo,
    autoUpload: row.autoUpload,
    approvePublish: row.approvePublish,
    makeShorts: row.makeShorts,
    course: row.course,
  };
}

/**
 * 재생목록 라우트(설계 `docs/specs/2026-12-21-lecture-video.md`). 노트와 자료 올리기는 기존 자료 라우트를 쓴다.
 * 상태 전이에 맞지 않는 요청(작업이 돌고 있음, 노트 없음, 화면 설계 없음)은 409 다.
 */
export function lectureRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    // 재생목록 화면: 자동 진행 설정, 묶음과 영상
    app.get('/api/projects/:id/lecture', (c) => {
      const id = pathId(c.req.param('id'));
      const settings = settingsOf(s.projects.get(id));
      return c.json({
        settings,
        episodes: s.episodes.views(id),
        groups: s.groups.views(id),
        playlist: playlistView(s, id),
      } satisfies LectureView);
    });
    app.put('/api/projects/:id/lecture/settings', async (c) => {
      const patch = await jsonBody(c.req.raw, SETTINGS);
      const id = pathId(c.req.param('id'));
      const before = playlistName(s.projects.get(id));
      const row = s.projects.setLectureSettings(id, patch);
      return c.json({ ...settingsOf(row), playlistError: await playlistRenamed(s, id, before) });
    });
    // 재생목록 이름 추천(결과는 `playlist.ideas`)
    app.post('/api/projects/:id/playlist/names', (c) => c.json(jobView(s.episodes.suggestNames(pathId(c.req.param('id')))), 202));

    // 추천받은 이름 고르기. 프로젝트 이름도 함께 바뀐다
    app.put('/api/projects/:id/playlist/name', async (c) => {
      const id = pathId(c.req.param('id'));
      const before = playlistName(s.projects.get(id));
      s.projects.nameAs(id, (await jsonBody(c.req.raw, NAME)).name);
      return c.json({ playlistError: await playlistRenamed(s, id, before) });
    });

    // 묶음을 만들고(자료는 `?group=` 으로 올린다) 그 자료를 영상으로 나눈다. `assetIds` 를 주면 앞의 영상은 두고 그 자료의 영상만 더한다
    app.post('/api/projects/:id/groups', async (c) => {
      const id = pathId(c.req.param('id'));
      const { name, assetIds } = await jsonBody(c.req.raw, NEW_GROUP);
      const row = s.groups.create(id, name);
      s.groups.take(row.id, assetIds);
      return c.json(
        s.groups.views(id).find((g) => g.id === row.id)!,
        201,
      );
    });
    app.patch('/api/groups/:id', async (c) => {
      const row = s.groups.rename(pathId(c.req.param('id')), (await jsonBody(c.req.raw, NAME)).name);
      return c.json(s.groups.views(row.projectId).find((g) => g.id === row.id)!);
    });
    app.delete('/api/groups/:id', (c) => {
      s.episodes.removeGroup(pathId(c.req.param('id')));
      return c.json({ ok: true });
    });
    app.post('/api/groups/:id/split', async (c) => {
      const { assetIds, existing } = await jsonBody(c.req.raw, SPLIT);
      const id = pathId(c.req.param('id'));
      s.groups.take(id, existing);
      return c.json(jobView(s.episodes.splitGroup(id, assetIds)), 202);
    });
    // 나눈 영상에서 만들 것을 고른다
    app.post('/api/groups/:id/pick', async (c) =>
      c.json(s.episodes.pick(pathId(c.req.param('id')), (await jsonBody(c.req.raw, PICK)).episodeIds).map(jobView), 202),
    );
    // 묶음을 고르지 않고 나누기, 모두 만들기(모바일)
    app.post('/api/projects/:id/lecture/topics', (c) => c.json(jobView(s.episodes.startTopics(pathId(c.req.param('id'))))));
    app.post('/api/projects/:id/lecture/write', (c) => c.json(s.episodes.writeWaiting(pathId(c.req.param('id'))).map(jobView)));

    // 주제를 직접 적어 영상을 더한다. 아직 만들지 않은 영상은 뺄 수 있다
    app.post('/api/projects/:id/episodes', async (c) => {
      const { topic } = await jsonBody(c.req.raw, TOPIC);
      return c.json(s.episodes.view(s.episodes.addTopic(pathId(c.req.param('id')), topic)), 201);
    });
    app.delete('/api/episodes/:id', (c) => {
      s.episodes.removeEpisode(pathId(c.req.param('id')));
      return c.json({ ok: true });
    });
    app.get('/api/episodes/:id', (c) => c.json(s.episodes.view(s.episodes.get(pathId(c.req.param('id'))))));
    // 만든 사람의 경험(선택). 다음에 대본을 쓸 때 쓴다
    app.put('/api/episodes/:id/experience', async (c) => {
      const id = pathId(c.req.param('id'));
      s.episodes.setExperience(id, (await jsonBody(c.req.raw, EXPERIENCE)).text);
      return c.json(s.episodes.view(s.episodes.get(id)));
    });
    // 편 하나 다시 쓰기
    app.post('/api/episodes/:id/write', (c) => c.json(jobView(s.episodes.write(pathId(c.req.param('id'))))));
    // 내용 검증, 고른 지적을 반영해 다시 쓰기
    app.post('/api/episodes/:id/check', (c) => c.json(jobView(s.episodes.check(pathId(c.req.param('id')))), 202));
    app.post('/api/episodes/:id/fix', async (c) => {
      const { findings } = await jsonBody(c.req.raw, FINDINGS);
      return c.json(jobView(s.episodes.fix(pathId(c.req.param('id')), findings)), 202);
    });
    // 영상 검증을 시작하거나, 고른 지적을 반영하거나, 남은 지적을 그대로 둔다
    app.post('/api/episodes/:id/review', (c) => c.json(jobView(s.episodes.review(pathId(c.req.param('id')))), 202));
    app.post('/api/episodes/:id/review/fix', async (c) => {
      const { findings } = await jsonBody(c.req.raw, FINDINGS);
      return c.json(jobView(s.episodes.fixReview(pathId(c.req.param('id')), findings)), 202);
    });
    app.post('/api/episodes/:id/review/accept', (c) => {
      const id = pathId(c.req.param('id'));
      s.episodes.acceptReview(id);
      return c.json(s.episodes.view(s.episodes.get(id)));
    });
    // 대본 승인(또는 다시 만들기): 아직 보지 않은 화면이면 영상 검증부터 한다
    app.post('/api/episodes/:id/render', (c) => c.json(jobView(s.episodes.make(pathId(c.req.param('id'))))));
  };
}
