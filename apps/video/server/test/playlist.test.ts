import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';

import { groupNameFrom, type LectureView } from '../src/api/playlist.ts';
import { jobRoute, parseScreen } from '../src/api/screens.ts';
import { videoEntry, type VideoState, videoSteps } from '../src/api/video-steps.ts';
import { asset, episode, setting, videoGroup } from '../src/db/schema.ts';
import { lectureToolName } from '../src/tools/lecture-tools.ts';
import { NAME_TOOL } from '../src/tools/name-tools.ts';
import { placeIn } from '../src/youtube/youtube-handlers.ts';
import { fakeGoogle } from './support/fake-google.ts';
import { type Harness, harness } from './support/harness.ts';
import { client } from './support/http.ts';
import { splitInto } from './support/topics.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const topic = (title: string) => ({ title, goal: `${title}의 목표`, covers: ['절'], targetSec: 180 });
const SAVE = lectureToolName('save_topics');

/** 나누기마다 `splits` 의 제목을 차례로 저장하는 가짜 Claude. 대본은 쓰지 않는다. */
function setup(splits: string[][], over: Parameters<typeof harness>[0] = {}) {
  h = harness({
    start: true,
    respond: async (req, tools) => {
      if (req.allowedTools.includes(SAVE)) {
        await tools.call(SAVE, { episodes: splits.shift()!.map(topic) });
      }
    },
    ...over,
  });
  const p = h.projects.create('재생목록');
  h.projects.setLectureSettings(p.id, { approveTopics: true });
  const c = client(h);
  const view = async () => (await (await c.get(`/api/projects/${p.id}/lecture`)).json()) as LectureView;
  const group = async (name: string, file: string) => {
    const { id } = (await (await c.json('POST', `/api/projects/${p.id}/groups`, { name })).json()) as { id: number };
    const assetId = put(p.id, id, file);
    expect((await c.json('POST', `/api/groups/${id}/split`, {})).status).toBe(202);
    await h.queue.idle();
    return { id, assetId };
  };
  return { id: p.id, c, view, group };
}

function put(projectId: number, groupId: number, file: string): number {
  const { id } = h.assets.writeBrief(projectId, file, `# ${file}\n\n내용`);
  h.groups.take(groupId, [id]);
  return id;
}

describe('묶음', () => {
  test('자료를 한 번 넣을 때마다 묶음이 생기고, 고른 영상만 만든다', async () => {
    const { c, view, group } = setup([['하나', '둘'], ['셋']]);
    const a = await group('첫 자료', 'a.md');
    const b = await group('둘째 자료', 'b.md');
    let v = await view();
    expect(v.groups).toMatchObject([
      { id: a.id, name: '첫 자료', assets: [{ file: 'a.md' }], waiting: true, splitting: false, error: null },
      { id: b.id, name: '둘째 자료', waiting: true },
    ]);
    expect(v.episodes.map((e) => [e.title, e.groupId])).toEqual([
      ['하나', a.id],
      ['둘', a.id],
      ['셋', b.id],
    ]);

    const [one, , three] = v.episodes;
    expect((await c.json('POST', `/api/groups/${a.id}/pick`, { episodeIds: [three!.id] })).status).toBe(400);
    expect((await c.json('POST', `/api/groups/${a.id}/pick`, { episodeIds: [one!.id] })).status).toBe(202);
    v = await view();
    expect(v.groups.map((g) => g.waiting)).toEqual([false, true]);
    expect(v.episodes.map((e) => e.status === 'PLANNED')).toEqual([false, true, true]);
  });

  test('기존 묶음에 자료를 더하면 앞의 영상은 두고 그 자료만 나눈다', async () => {
    const { id, c, view, group } = setup([['하나'], ['둘']]);
    const a = await group('자료', 'a.md');
    const before = (await view()).episodes[0]!.id;
    const more = put(id, a.id, 'b.md');
    expect((await c.json('POST', `/api/groups/${a.id}/split`, { assetIds: [more] })).status).toBe(202);
    await h.queue.idle();
    const v = await view();
    expect(v.groups).toHaveLength(1);
    expect(v.episodes.map((e) => e.title)).toEqual(['하나', '둘']);
    expect(v.episodes[0]!.id).toBe(before);
    const last = h.runner.requests.filter((r) => r.allowedTools.includes(SAVE)).at(-1)!;
    expect(last.prompt).toContain('briefs/b.md');
    expect(last.prompt).not.toContain('briefs/a.md');
  });

  test('나중에 더한 영상도 묶음의 차례를 따르고, 묶음 없는 영상은 맨 뒤다', async () => {
    const { id, c, view } = setup([]);
    const [one] = splitInto(h, id, [topic('하나')], '가');
    const own = await c.json('POST', `/api/projects/${id}/episodes`, { topic: '직접 적은 주제\n자세한 설명' });
    expect(own.status).toBe(201);
    splitInto(h, id, [topic('둘')], '나');
    h.episodes.saveTopics(one!.groupId!, [topic('셋')], true);
    const v = await view();
    expect(v.episodes.map((e) => [e.title, e.groupId === null])).toEqual([
      ['하나', false],
      ['셋', false],
      ['둘', false],
      ['직접 적은 주제', true],
    ]);
    expect(v.episodes[3]).toMatchObject({ note: '직접 적은 주제\n자세한 설명' });
    expect((await c.json('POST', `/api/projects/${id}/episodes`, { topic: ' ' })).status).toBe(400);
  });

  test('이름을 바꾸고, 자료와 영상까지 삭제한다. 유튜브에 올린 영상이 있으면 삭제하지 않는다', async () => {
    const { id, c, view, group } = setup([['하나']]);
    const a = await group('자료', 'a.md');
    expect(await (await c.json('PATCH', `/api/groups/${a.id}`, { name: ' 새  이름 ' })).json()).toMatchObject({ name: '새 이름' });
    const ep = (await view()).episodes[0]!;
    h.database.db.update(episode).set({ youtubeId: 'x', status: 'UPLOADED' }).where(eq(episode.id, ep.id)).run();
    expect((await c.json('DELETE', `/api/groups/${a.id}`)).status).toBe(409);
    expect((await c.json('DELETE', `/api/episodes/${ep.id}`)).status).toBe(409);
    h.database.db.update(episode).set({ youtubeId: null, status: 'PLANNED' }).where(eq(episode.id, ep.id)).run();
    expect((await c.json('DELETE', `/api/groups/${a.id}`)).status).toBe(200);
    expect(await view()).toMatchObject({ groups: [], episodes: [] });
    expect(h.assets.list(id)).toEqual([]);
  });

  test('묶음이 없던 때의 영상과 자료는 프로젝트마다 묶음 하나가 되고, 두 번 하지 않는다', () => {
    h = harness();
    const p = h.projects.create('옛 프로젝트');
    h.assets.writeBrief(p.id, '01_note.md', '# 1주차: 컴퓨터의 구조\n\n내용');
    const row = { projectId: p.id, goal: 'g', covers: [], targetSec: 180 };
    h.database.db
      .insert(episode)
      .values([
        { ...row, number: 1, title: '하나', status: 'UPLOADED', youtubeId: 'x' },
        { ...row, number: 2, title: '둘', status: 'PLANNED' },
      ])
      .run();
    h.database.db.delete(setting).where(eq(setting.key, 'groups.adopted')).run();
    h.groups.adoptOld();
    h.groups.adoptOld();
    const [g, ...rest] = h.groups.list(p.id);
    expect(rest).toEqual([]);
    expect(g).toMatchObject({ name: '컴퓨터의 구조', waiting: false });
    expect(h.episodes.list(p.id).map((e) => e.groupId)).toEqual([g!.id, g!.id]);
    expect(h.database.db.select({ g: asset.groupId }).from(asset).all()).toEqual([{ g: g!.id }]);
    expect(h.database.db.select().from(videoGroup).all()).toHaveLength(1);
  });

  test('묶음 이름은 노트의 제목이나 파일 이름에서 따고 차례 번호를 뺀다', () => {
    expect(groupNameFrom('a.md', '머리말\n# **3주차 - RAID**\n')).toBe('RAID');
    expect(groupNameFrom('02.Memory_Hierarchy.pdf', null)).toBe('Memory Hierarchy');
    expect(groupNameFrom('2026 계획.md', null)).toBe('계획');
    expect(groupNameFrom('3D 프린터.md', null)).toBe('3D 프린터');
  });
});

describe('재생목록 이름과 차례', () => {
  test('AI 가 이름을 추천하고, 차례 번호가 든 이름은 받지 않는다. 고르면 유튜브의 이름도 바꾼다', async () => {
    const names = (head: string) => ['가', '나', '다'].map((x) => ({ name: `${head} ${x}`, why: '이유' }));
    let refused = '';
    const google = fakeGoogle();
    const { id, c, view } = setup([], {
      env: { VIDEO_AGENT_GOOGLE_CLIENT_ID: 'c', VIDEO_AGENT_GOOGLE_CLIENT_SECRET: 's' },
      fetch: google.fetch,
      respond: async (req, tools) => {
        if (req.allowedTools.includes(NAME_TOOL)) {
          refused = JSON.stringify(await tools.call(NAME_TOOL, { names: names('1주차') }));
          await tools.call(NAME_TOOL, { names: names('컴퓨터') });
        }
      },
    });
    expect((await c.json('POST', `/api/projects/${id}/playlist/names`)).status).toBe(409);
    splitInto(h, id, [topic('하나')]);
    expect((await c.json('POST', `/api/projects/${id}/playlist/names`)).status).toBe(202);
    await h.queue.idle();
    expect(refused).toContain('차례 번호');
    expect((await view()).playlist).toMatchObject({
      name: '재생목록',
      url: null,
      suggesting: false,
      ideas: [{ name: '컴퓨터 가' }, {}, {}],
    });

    const set = await c.json('PUT', `/api/projects/${id}/playlist/name`, { name: '컴퓨터 가' });
    expect(await set.json()).toEqual({ playlistError: null });
    expect(h.projects.get(id)).toMatchObject({ name: '컴퓨터 가', course: null });
    expect((await view()).playlist).toMatchObject({ name: '컴퓨터 가', ideas: [] });
    // 아직 만든 재생목록이 없으면 유튜브를 부르지 않는다
    expect(google.find((x) => x.url.includes('/playlists'))).toEqual([]);
  });

  test('재생목록에서 앞 영상의 바로 뒤에 넣는다', () => {
    const v = (id: number, youtubeId: string | null) => ({ id, youtubeId });
    const order = [v(1, 'a'), v(2, null), v(3, 'c'), v(4, null)];
    expect(placeIn(order, 2, ['x', 'a', 'c'])).toBe(2);
    expect(placeIn([v(9, null), ...order], 9, ['x', 'a', 'c'])).toBe(1);
    expect(placeIn(order, 4, ['a', 'c'])).toBeUndefined();
    expect(placeIn(order, 2, [])).toBeUndefined();
  });
});

describe('영상의 단계', () => {
  const base: VideoState = {
    id: 1,
    title: 'T',
    source: 'NOTES',
    status: 'PLANNED',
    failedStep: null,
    waits: null,
    hasScript: false,
    ownVideo: false,
    videoSec: null,
    kit: false,
    shortMaking: false,
    privacy: null,
    scheduled: false,
  };
  const at = (over: Partial<VideoState>) => {
    const { step, state } = videoEntry({ ...base, ...over });
    return [step, state];
  };

  test('할 일이 남은 첫 단계가 지금이고, 아직 못 여는 단계는 먼저 할 일을 알린다', () => {
    expect(videoSteps(base).map((s) => s.state)).toEqual(['done', 'cur', 'locked', 'locked', 'locked']);
    expect(videoSteps(base)[2]!.lock).toContain('대본을 만들면');
    expect(at({ status: 'WRITING' })).toEqual(['script', 'run']);
    expect(at({ status: 'WRITTEN', hasScript: true, waits: 'check' })).toEqual(['script', 'wait']);
    expect(at({ status: 'FAILED', hasScript: true, failedStep: 'making' })).toEqual(['making', 'err']);
    expect(at({ status: 'RENDERED', hasScript: true, videoSec: 60, kit: true })).toEqual(['publish', 'wait']);
    expect(at({ status: 'UPLOADED', hasScript: true, videoSec: 60, privacy: 'private' })).toEqual(['upload', 'wait']);
    expect(at({ status: 'UPLOADED', hasScript: true, videoSec: 60, privacy: 'public' })).toEqual(['upload', 'done']);
    expect(at({ status: 'RENDERED', ownVideo: true, videoSec: 60 })).toEqual(['publish', 'cur']);
  });

  test('옛 주소는 재생목록으로, 작업은 그 영상의 단계로 간다', () => {
    for (const old of ['topics', 'lecture', 'publish', 'upload']) {
      expect(parseScreen(join('/projects/3', old))).toEqual({ screen: 'playlist', projectId: 3 });
    }
    expect(parseScreen('/projects/3/videos/8/script')).toEqual({ screen: 'video', projectId: 3, episodeId: 8, step: 'script' });
    expect(jobRoute({ kind: 'RENDER', projectId: 3, stage: null, episodeId: 8 })).toEqual({
      screen: 'video',
      projectId: 3,
      episodeId: 8,
      step: 'making',
    });
  });
});
