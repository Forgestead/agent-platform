import { pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import type { LectureSettings } from '../api/lecture.ts';
import { EXPERIENCE_MAX } from '../api/story.ts';
import type { Services } from '../boot/services.ts';
import type { ProjectRow } from '../db/schema.ts';
import { jobView } from '../jobs/views.ts';
import { FINDINGS } from '../tools/check-tools.ts';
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
 * 강의 영상 라우트(설계 `docs/specs/2026-12-21-lecture-video.md`). 노트와 자료 올리기는 기존 자료 라우트를 쓴다.
 * 상태 전이에 맞지 않는 요청(작업이 돌고 있음, 노트 없음, 화면 설계 없음)은 409 다.
 */
export function lectureRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    // 강의 화면: 자동 진행 설정과 편 목록
    app.get('/api/projects/:id/lecture', (c) => {
      const id = pathId(c.req.param('id'));
      const settings = settingsOf(s.projects.get(id));
      return c.json({ settings, episodes: s.episodes.list(id).map((e) => s.episodes.view(e)) });
    });
    app.put('/api/projects/:id/lecture/settings', async (c) => {
      const patch = await jsonBody(c.req.raw, SETTINGS);
      return c.json(settingsOf(s.projects.setLectureSettings(pathId(c.req.param('id')), patch)));
    });
    // 주제 나누기 시작(다시 나누기도 같다)
    app.post('/api/projects/:id/lecture/topics', (c) => c.json(jobView(s.episodes.startTopics(pathId(c.req.param('id'))))));
    // 주제 승인: 아직 쓰지 않은 편 모두의 대본, 화면 작업을 넣는다
    app.post('/api/projects/:id/lecture/write', (c) => c.json(s.episodes.writeAll(pathId(c.req.param('id'))).map(jobView)));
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
