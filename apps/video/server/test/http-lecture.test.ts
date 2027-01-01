import { afterEach, describe, expect, test } from 'bun:test';

import type { EpisodeView, LectureSettings } from '../src/api/lecture.ts';
import { lectureToolName } from '../src/tools/lecture-tools.ts';
import { type Harness, harness } from './support/harness.ts';
import { client } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const TOPICS = { episodes: [{ title: '하나', goal: '목표', covers: ['절'], targetSec: 180 }] };

describe('강의 영상 HTTP', () => {
  test('설정을 고치고, 주제를 나누고, 편 목록을 읽는다. 전이에 맞지 않으면 409', async () => {
    h = harness({
      start: true,
      respond: async (req, tools) => {
        if (req.allowedTools.includes(lectureToolName('save_topics'))) {
          await tools.call(lectureToolName('save_topics'), TOPICS);
        }
      },
    });
    const c = client(h);
    const p = h.projects.create('강의', { category: 'LECTURE' });

    const noNotes = await c.json('POST', `/api/projects/${p.id}/lecture/topics`);
    expect(noNotes.status).toBe(409);
    expect(((await noNotes.json()) as { result: string }).result).toContain('자료를 먼저');

    const set = await c.json('PUT', `/api/projects/${p.id}/lecture/settings`, { approveTopics: true, course: ' 운영체제 ' });
    expect((await set.json()) as LectureSettings & { playlistError: string | null }).toEqual({
      approveTopics: true,
      approveScripts: false,
      checkContent: true,
      checkVideo: true,
      autoUpload: true,
      approvePublish: true,
      makeShorts: true,
      course: '운영체제',
      playlistError: null,
    });

    h.assets.writeBrief(p.id, 'notes.md', '# 노트');
    const started = await c.json('POST', `/api/projects/${p.id}/lecture/topics`);
    expect(started.status).toBe(200);
    await h.queue.idle();

    const read = (await (await c.get(`/api/projects/${p.id}/lecture`)).json()) as {
      settings: LectureSettings;
      episodes: EpisodeView[];
    };
    expect(read.settings.approveTopics).toBe(true);
    expect(read.episodes.map((e) => [e.number, e.title, e.status, e.videoUrl])).toEqual([[1, '하나', 'PLANNED', null]]);

    const notWritten = await c.json('POST', `/api/episodes/${read.episodes[0]!.id}/render`);
    expect(notWritten.status).toBe(409);
    expect((await c.get('/api/episodes/9999')).status).toBe(404);
  });
});
