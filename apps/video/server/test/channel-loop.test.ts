import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';

import type { EpisodeView } from '../src/api/lecture.ts';
import type { PerformanceView } from '../src/api/performance.ts';
import type { TopicView } from '../src/api/topic.ts';
import { episode } from '../src/db/schema.ts';
import { episodeDir } from '../src/lecture/episode-view.ts';
import { shellStatus } from '../src/shell/status.ts';
import { IDEA_TOOL } from '../src/tools/idea-tools.ts';
import { performanceBlock } from '../src/youtube/performance-prompt.ts';
import { GIVE_UP_MS, PublishWatch } from '../src/youtube/publish-watch.ts';
import { retentionDrops } from '../src/youtube/retention.ts';
import { fakeGoogle, googleError, type GoogleRoute } from './support/fake-google.ts';
import { samplePlan } from './support/fixtures.ts';
import { type Harness, harness, type Respond } from './support/harness.ts';
import { client } from './support/http.ts';
import { splitInto } from './support/topics.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const env = {
  VIDEO_AGENT_GOOGLE_CLIENT_ID: 'client-1.apps.googleusercontent.com',
  VIDEO_AGENT_GOOGLE_CLIENT_SECRET: 'secret-1',
  VIDEO_AGENT_FFMPEG: '/없는/ffmpeg',
};
const HOUR = 60 * 60_000;

/** 유튜브에 비공개로 올린 200초짜리 편 하나. */
async function uploaded(routes: GoogleRoute[] = [], respond?: Respond) {
  const google = fakeGoogle(routes);
  h = harness({ env, fetch: google.fetch, start: true, respond });
  await h.youtube.finishConnect('code-1', new URL(h.youtube.startConnect()).searchParams.get('state')!);
  const p = h.projects.create('3주차 RAID', { category: 'LECTURE' });
  h.projects.setLectureSettings(p.id, { approvePublish: false });
  const [row] = splitInto(h, p.id, [{ title: 'RAID-0', goal: '줄무늬 배치를 안다.', covers: ['4'], targetSec: 180 }]);
  const dir = join(h.projects.dirOf(p.id), episodeDir(1));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'episode.mp4'), new Uint8Array(1000));
  h.episodes.saveVisual(row!.id, {
    title: 'RAID-0 한 번에 보기',
    scenes: [{ id: 's', heading: '시작', elements: [], beats: [{ say: '안녕하세요', show: [], focus: [], hide: [] }] }],
  });
  h.episodes.rendered(row!.id, 200, [
    { start: 0, title: '시작' },
    { start: 60, title: '주소 계산' },
    { start: 150, title: '정리' },
  ]);
  await h.queue.idle();
  return { google, projectId: p.id, id: row!.id, c: client(h) };
}

const turns = () => shellStatus(h).turns.map((t) => t.ask);

describe('예약 공개', () => {
  test('비공개로 예약을 보내고, 할 일에서 빠지고, 취소하면 돌아온다', async () => {
    const { google, id, c, projectId } = await uploaded();
    const sent = () => JSON.parse(google.find((x) => x.method === 'PUT' && x.url.endsWith('part=status')).at(-1)!.body!).status;
    expect(turns()).toEqual(['영상 공개 확인']);
    const at = Date.now() + HOUR;
    const res = await c.json('PUT', `/api/episodes/${id}/schedule`, { publishAt: at });
    expect(((await res.json()) as EpisodeView).youtube).toMatchObject({ privacy: 'private', publishAt: at, schedulable: true });
    expect(sent()).toMatchObject({ privacyStatus: 'private', publishAt: new Date(at).toISOString(), license: 'youtube' });
    expect(turns()).toEqual([]);
    expect(h.projects.summary(h.projects.get(projectId)).lecture).toMatchObject({ uploaded: 1, published: 0, waiting: 0, next: null });

    await c.json('PUT', `/api/episodes/${id}/schedule`, { publishAt: null });
    expect(sent()).not.toHaveProperty('publishAt');
    expect(turns()).toEqual(['영상 공개 확인']);
    expect((await c.json('PUT', `/api/episodes/${id}/schedule`, { publishAt: null })).status).toBe(409);
  });

  test('지난 시각과 한 번 공개한 영상은 유튜브에 보내지 않고 거절한다', async () => {
    const { google, id, c } = await uploaded();
    expect((await c.json('PUT', `/api/episodes/${id}/schedule`, { publishAt: Date.now() - 1 })).status).toBe(400);
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'private' });
    const calls = google.calls.length;
    expect((await c.json('PUT', `/api/episodes/${id}/schedule`, { publishAt: Date.now() + HOUR })).status).toBe(409);
    expect(google.calls).toHaveLength(calls);
    expect(h.episodes.view(h.episodes.get(id)).youtube?.schedulable).toBe(false);
  });

  test('시각이 되면 유튜브에 물어 공개로 맞추고, 끝내 공개되지 않으면 사람에게 돌려준다', async () => {
    const live = { privacy: 'private', fail: false };
    const { id, c } = await uploaded([
      (x) =>
        !x.url.includes('/videos?part=statistics')
          ? undefined
          : live.fail
            ? googleError(403, 'quotaExceeded')
            : Response.json({ items: [{ id: 'vid1', status: { privacyStatus: live.privacy } }] }),
    ]);
    const watch = new PublishWatch(h);
    const at = Date.now() + HOUR;
    await c.json('PUT', `/api/episodes/${id}/schedule`, { publishAt: at });
    await watch.tick(at - 1);
    expect(h.episodes.get(id).publishAt?.getTime()).toBe(at);
    live.fail = true;
    await watch.tick(at + 1);
    expect(h.episodes.get(id)).toMatchObject({ youtubePrivacy: 'private', publishAt: new Date(at) });
    live.fail = false;
    live.privacy = 'public';
    await watch.tick(at + 11 * 60_000);
    expect(h.episodes.get(id)).toMatchObject({ youtubePrivacy: 'public', publishAt: null });
    expect(h.episodes.get(id).publishedAt).not.toBeNull();

    // 시각이 한참 지났는데 유튜브에 예약도 공개도 없다
    live.privacy = 'private';
    h.database.db
      .update(episode)
      .set({ youtubePrivacy: 'private', publishAt: new Date(at) })
      .where(eq(episode.id, id))
      .run();
    await watch.tick(at + GIVE_UP_MS + HOUR);
    expect(h.episodes.get(id).publishAt).toBeNull();
    expect(turns()).toEqual(['영상 공개 확인']);
  });

  test('유튜브에서 바꾼 예약도 통계를 읽을 때 맞춘다', async () => {
    const at = new Date(Date.now() + HOUR);
    const { id, c } = await uploaded([
      (x) =>
        x.url.includes('/videos?part=statistics')
          ? Response.json({ items: [{ id: 'vid1', status: { privacyStatus: 'private', publishAt: at.toISOString() } }] })
          : undefined,
    ]);
    await c.get('/api/channel/stats');
    expect(h.episodes.get(id).publishAt).toEqual(at);
  });
});

describe('성과 되돌리기', () => {
  test('시청 지속에서 많이 나간 구간과 그 챕터를 찾는다', () => {
    const points = Array.from({ length: 100 }, (_, i) => ({ at: (i + 1) / 100, watch: i < 3 ? 1 - i * 0.2 : i < 40 ? 0.5 : 0.2 }));
    const [first, ...rest] = retentionDrops(points, 100, [
      { start: 0, title: '시작' },
      { start: 30, title: '계산' },
    ]);
    expect(first).toMatchObject({ from: { watch: 0.5 }, to: { watch: 0.2 }, chapter: '계산' });
    expect(rest).toEqual([]);
    expect(retentionDrops(points, null, [])[0]?.chapter).toBeNull();
    expect(retentionDrops([], 100, [])).toEqual([]);
  });

  test('공개한 영상의 성과를 읽어 남기고, 새로 읽은 것은 다시 묻지 않는다', async () => {
    const { google, id, c } = await uploaded();
    expect((await c.get(`/api/episodes/${id}/performance`)).status).toBe(409);
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    const view = (await (await c.get(`/api/episodes/${id}/performance`)).json()) as PerformanceView;
    expect(view).toMatchObject({ views: 12, likes: 3, avgViewPct: 47.5, videoSec: 200, drops: [{ chapter: '주소 계산' }] });
    expect(view.retention).toHaveLength(100);
    const asked = google.find((x) => x.url.includes('elapsedVideoTimeRatio'));
    expect(new URL(asked[0]!.url).searchParams.get('filters')).toBe('video==vid1');
    await c.get(`/api/episodes/${id}/performance`);
    expect(google.find((x) => x.url.includes('elapsedVideoTimeRatio'))).toHaveLength(1);

    const block = performanceBlock(h.performance.list()).join('\n');
    expect(block).toContain('「RAID-0 한 번에 보기」: 길이 3분 20초, 조회 12, 좋아요 3, 평균 시청 비율 48%');
    expect(block).toContain('챕터 「주소 계산」');
    // 다시 만든 영상의 길이와 챕터로 옛 성과를 읽지 않는다
    h.database.db.update(episode).set({ status: 'RENDERED' }).where(eq(episode.id, id)).run();
    expect(performanceBlock(h.performance.list()).join('\n')).toContain('영상의 38% 지점');
  });

  test('기획의 시스템 프롬프트에 싣고, 유튜브를 읽지 못해도 기획은 돈다', async () => {
    const live = { fail: false };
    const { id, c } = await uploaded(
      [(x) => (live.fail && x.url.includes('/videos?part=statistics') ? googleError(403, 'quotaExceeded') : undefined)],
      async (req, tools) => {
        if (req.allowedTools.includes('mcp__video__save_plan')) {
          await tools.call('mcp__video__save_plan', samplePlan() as unknown as Record<string, unknown>);
        }
      },
    );
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    const plan = async () => {
      const p = h.projects.create('새 영상');
      h.assets.writeBrief(p.id, '설명.md', '설명');
      const job = h.stages.run(p.id, 'PLAN');
      await h.queue.idle();
      expect(h.jobs.find(job.id)?.status).toBe('DONE');
      return h.runner.requests.at(-1)!.appendSystemPrompt ?? '';
    };
    live.fail = true;
    expect(await plan()).not.toContain('지난 영상 성과');
    live.fail = false;
    expect(await plan()).toContain('평균 시청 비율 48%');
  });
});

describe('주제 후보 추천', () => {
  const idea = (title: string) => ({ title, note: '다룰 내용', evidence: '「RAID-0 한 번에 보기」 평균 시청 비율 48%' });

  test('성과와 이미 만든 주제를 싣고, 웹과 저장 도구만 주고, 겹치는 주제는 거절한다', async () => {
    const answers: string[] = [];
    const { id, c } = await uploaded([], async (req, tools) => {
      if (!req.allowedTools.includes(IDEA_TOOL)) {
        return;
      }
      const again = await tools.call(IDEA_TOOL, { ideas: [idea('raid-0')] });
      answers.push(JSON.stringify(again));
      await tools.call(IDEA_TOOL, { ideas: [idea('RAID-5 패리티'), idea('RAID-10 배치')] });
    });
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    const res = await c.json('POST', '/api/topics/suggest', { hint: '저장 장치 쪽으로' });
    expect(await res.json()).toMatchObject({ kind: 'IDEAS', projectId: 0 });
    await h.queue.idle();
    const req = h.runner.requests.at(-1)!;
    expect(req.allowedTools).toEqual(['WebSearch', 'WebFetch', IDEA_TOOL]);
    expect(req.prompt).toContain('저장 장치 쪽으로');
    expect(req.appendSystemPrompt).toContain('3주차 RAID: RAID-0');
    expect(req.appendSystemPrompt).toContain('평균 시청 비율 48%');
    expect(answers[0]).toContain('이미 있는 주제');
    const list = (await (await c.get('/api/topics')).json()) as TopicView[];
    expect(list.map((t) => [t.title, t.source])).toEqual([
      ['RAID-5 패리티', 'CLAUDE'],
      ['RAID-10 배치', 'CLAUDE'],
    ]);
    expect(list[0]!.note).toContain('근거: 「RAID-0 한 번에 보기」');
    expect(shellStatus(h).notices.find((n) => n.title.startsWith('주제 후보 추천'))).toMatchObject({ href: '/', level: 'ok' });
  });

  test('이미 찾고 있으면 거절하고, 남기지 않으면 실패한다', async () => {
    h = harness({ respond: () => ({}) });
    const job = h.topics.suggest('');
    expect(() => h.topics.suggest('')).toThrow('이미 찾고');
    h.start();
    await h.queue.idle();
    expect(h.jobs.find(job.id)).toMatchObject({ status: 'FAILED', error: expect.stringContaining('save_ideas') });
  });
});
