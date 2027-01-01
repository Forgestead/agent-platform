import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import type { EpisodeView } from '../src/api/lecture.ts';
import type { EpisodeVisual } from '../src/api/visual.ts';
import { READ_RULES } from '../src/jobs/kinds.ts';
import { episodeDir } from '../src/lecture/episode-view.ts';
import type { RenderEpisode } from '../src/lecture/lecture-handlers.ts';
import { buildTimeline } from '../src/render/timeline.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';
import { shellStatus } from '../src/shell/status.ts';
import { REVIEW_TOOL } from '../src/tools/review-tools.ts';
import { SHORT_TOOL } from '../src/tools/short-tools.ts';
import { fakeGoogle, type GoogleRoute } from './support/fake-google.ts';
import { fakeInspect, fakeShort, type Harness, harness, type HarnessOptions } from './support/harness.ts';
import { client } from './support/http.ts';
import { splitInto } from './support/topics.ts';

let h: Harness;
/** 있으면 이것이 풀릴 때까지 가짜 렌더러가 기다린다. */
let gate: Promise<void> | null = null;
afterEach(async () => {
  gate = null;
  await h?.close();
});

const env = {
  VIDEO_AGENT_GOOGLE_CLIENT_ID: 'client-1.apps.googleusercontent.com',
  VIDEO_AGENT_GOOGLE_CLIENT_SECRET: 'secret-1',
  VIDEO_AGENT_BROWSER: process.execPath,
  VIDEO_AGENT_FFMPEG: process.execPath,
};

const VISUAL: EpisodeVisual = parseEpisodeVisual({
  title: '전원을 끄면',
  scenes: [
    { id: 'flat', heading: '정리', beats: [{ say: '표로 봅니다' }] },
    { id: 'ram', heading: '메모리', world: { kind: 'memory' }, beats: [{ say: '꺼집니다', shot: 'fly' }] },
  ],
});

/** 찍지 않고 파일만 두는 가짜. */
function renderer() {
  const made: { visual: EpisodeVisual; tall: boolean }[] = [];
  const renderEpisode: RenderEpisode = async ({ visual, cover, outDir }) => {
    await gate;
    made.push({ visual, tall: cover.tall ?? false });
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'episode.mp4'), new Uint8Array(500));
    writeFileSync(join(outDir, 'captions.srt'), '1\n00:00:00,000 --> 00:00:01,000\n전원\n');
    const timeline = buildTimeline(
      visual,
      visual.scenes.map((s) => s.beats.map(() => 5)),
    );
    const none = { frames: 0, captured: 0, segments: { made: 0, total: 0 }, overflow: [], chapters: [] };
    return { ...none, videoPath: '', audioPath: '', captionsPath: '', posterPath: '', seconds: timeline.total, timeline };
  };
  return { made, renderEpisode };
}

async function setup(options: HarnessOptions = {}, settings: object = {}, routes: GoogleRoute[] = [], visual = VISUAL) {
  const google = fakeGoogle(routes);
  const { made, renderEpisode } = renderer();
  h = harness({ env, fetch: google.fetch, start: true, renderEpisode, ...options });
  const state = new URL(h.youtube.startConnect()).searchParams.get('state')!;
  await h.youtube.finishConnect('code-1', state);
  const p = h.projects.create('3주차', { category: 'LECTURE' });
  h.projects.setLectureSettings(p.id, settings);
  const [row] = splitInto(h, p.id, [{ title: '전원', goal: '왜 사라지는지 안다.', covers: ['4'], targetSec: 180 }]);
  const id = row!.id;
  const dir = join(h.projects.dirOf(p.id), episodeDir(1));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'episode.mp4'), new Uint8Array(1000));
  h.episodes.saveVisual(id, visual);
  h.episodes.rendered(id, 120);
  await h.queue.idle();
  return { google, made, projectId: p.id, id, view: () => h.episodes.view(h.episodes.get(id)), c: client(h) };
}

const uploads = (google: ReturnType<typeof fakeGoogle>) =>
  google
    .find((x) => x.url.includes('/upload/youtube/v3/videos'))
    .map((x) => (JSON.parse(x.body!) as { snippet: { title: string; description: string }; status: { privacyStatus: string } }).snippet);
const privacies = (google: ReturnType<typeof fakeGoogle>) =>
  google
    .find((x) => x.method === 'PUT' && x.url.includes('part=status'))
    .map((x) => (JSON.parse(x.body!) as { status: { privacyStatus: string } }).status.privacyStatus);

describe('쇼츠', () => {
  test('공개 준비 뒤에 본편의 3D 장면으로 세로 영상을 만들고, 본편과 함께 업로드하고 공개한다', async () => {
    const { google, made, projectId, id, view, c } = await setup();
    expect(view()).toMatchObject({ status: 'RENDERED', canShort: true, short: { state: 'READY', use: true, error: null } });
    const video = view().short!.video!;
    expect(video.titles.map((t) => t.title)).toEqual(['짧은 제목', '다른 제목']);
    expect(video.beats).toHaveLength(4);
    expect(video.beats[0]!.at).toBeLessThan(1);
    expect(video.beats[0]!.stillUrl).toStartWith(`/api/projects/${projectId}/files/outputs/episodes/1/short/review/short-1-1.jpg?v=`);
    expect(made).toHaveLength(1);
    expect(made[0]!.tall).toBe(true);
    expect(made[0]!.visual.scenes.map((s) => [s.id, s.heading, s.world?.kind])).toEqual([
      ['short-1', null, 'memory'],
      ['short-2', null, 'memory'],
    ]);
    const req = h.runner.requests.find((r) => r.allowedTools.includes(SHORT_TOOL))!;
    expect([...req.allowedTools]).toEqual([...READ_RULES, SHORT_TOOL]);
    expect(req.appendSystemPrompt).toContain('## flat (평면, 쓰지 못한다)');
    expect(shellStatus(h).turns.map((t) => t.ask)).toEqual(['썸네일, 제목, 쇼츠 확인']);

    expect((await c.json('PUT', `/api/episodes/${id}/short`, { title: 1, titles: ['하나', '왜 사라질까'] })).status).toBe(200);
    expect((await c.json('PUT', `/api/episodes/${id}/short`, { title: 2 })).status).toBe(400);
    h.episodes.upload(id);
    await h.queue.idle();
    const [main, short] = uploads(google);
    expect(short!.title).toBe('왜 사라질까');
    const { youtube } = view();
    expect(short!.description).toStartWith(`본편: ${main!.title}\n${youtube!.url}`);
    expect(youtube).toMatchObject({ privacy: 'private', shortError: null });
    expect(youtube!.shortUrl).not.toBe(youtube!.url);
    expect(youtube!.shortUrl).not.toBeNull();

    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    expect(privacies(google)).toEqual(['public', 'public']);
    await c.json('DELETE', `/api/episodes/${id}/youtube`);
    expect(google.find((x) => x.method === 'DELETE')).toHaveLength(2);
    expect(view()).toMatchObject({ status: 'RENDERED', youtube: null, short: { state: 'READY' } });
  });

  test('쇼츠를 빼면 본편만 올리고, 나중에 쇼츠만 올리면 본편의 공개 범위를 따른다', async () => {
    const { google, id, view, c } = await setup();
    await c.json('PUT', `/api/episodes/${id}/short`, { use: false });
    h.episodes.upload(id);
    await h.queue.idle();
    expect(uploads(google)).toHaveLength(1);
    expect(view().youtube!.shortUrl).toBeNull();
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    expect((await c.json('POST', `/api/episodes/${id}/short/upload`)).status).toBe(409);
    await c.json('PUT', `/api/episodes/${id}/short`, { use: true });
    expect((await c.json('POST', `/api/episodes/${id}/short/upload`)).status).toBe(202);
    await h.queue.idle();
    expect(uploads(google)).toHaveLength(2);
    expect(view()).toMatchObject({ status: 'UPLOADED', youtube: { privacy: 'public', shortError: null } });
    expect(privacies(google)).toEqual(['public', 'public']);
  });

  test('쇼츠를 올리지 못해도 본편은 올라가고 이유가 남는다', async () => {
    let sent = 0;
    const { id, view } = await setup({}, {}, [
      (x) =>
        x.url.includes('/upload/youtube/v3/videos') && x.method === 'POST' && ++sent === 2
          ? new Response('no', { status: 400 })
          : undefined,
    ]);
    h.episodes.upload(id);
    await h.queue.idle();
    expect(view()).toMatchObject({ status: 'UPLOADED', youtube: { shortUrl: null } });
    expect(view().youtube!.shortError).toStartWith('쇼츠를 업로드하지 못했습니다.');
  });

  test('확인을 끄면 쇼츠가 끝난 뒤 함께 올리고, 쇼츠를 못 만들면 본편만 올린다', async () => {
    const both = await setup({}, { approvePublish: false });
    expect(uploads(both.google)).toHaveLength(2);
    await h.close();
    const one = await setup({ short: () => Promise.resolve() }, { approvePublish: false });
    expect(uploads(one.google)).toHaveLength(1);
    expect(one.view()).toMatchObject({ status: 'UPLOADED', short: { state: 'FAILED', video: null } });
  });

  test('설정을 껐거나 3D 장면이 없으면 만들지 않는다', async () => {
    expect((await setup({}, { makeShorts: false })).view()).toMatchObject({ short: null, canShort: true });
    await h.close();
    const flat = await setup({}, {}, [], { ...VISUAL, scenes: [VISUAL.scenes[0]!] });
    expect(flat.view()).toMatchObject({ status: 'RENDERED', short: null, canShort: false });
    expect((await flat.c.json('POST', `/api/episodes/${flat.id}/short`)).status).toBe(409);
  });

  test('말만 고치면 Claude 없이 다시 찍고, 다시 만들기는 앞 이야기를 피한다', async () => {
    const { made, id, view, c } = await setup();
    const says = view().short!.video!.beats.map((b) => b.say);
    const calls = h.runner.requests.length;
    expect((await c.json('PUT', `/api/episodes/${id}/short/says`, { says: says.slice(1) })).status).toBe(400);
    expect((await c.json('PUT', `/api/episodes/${id}/short/says`, { says: says.map(() => '가나다라 '.repeat(32)) })).status).toBe(400);
    let open = () => {};
    gate = new Promise((done) => (open = done));
    expect((await c.json('PUT', `/api/episodes/${id}/short/says`, { says: ['고친 첫 문장', ...says.slice(1)] })).status).toBe(202);
    // 만드는 동안에도 앞의 것이 보이고 썸네일과 제목을 고를 수 있다
    expect(view().short).toMatchObject({ state: 'MAKING', video: { title: 0 } });
    expect((await c.json('PUT', `/api/episodes/${id}/kit`, { title: 1 })).status).toBe(200);
    expect((await c.json('POST', `/api/episodes/${id}/short`)).status).toBe(409);
    open();
    gate = null;
    await h.queue.idle();
    expect(h.runner.requests).toHaveLength(calls);
    expect(made.at(-1)!.visual.scenes[0]!.beats[0]!.say).toBe('고친 첫 문장');
    expect(view().short!.video!.beats[0]!.say).toBe('고친 첫 문장');

    const again = (await (await c.json('POST', `/api/episodes/${id}/short`)).json()) as { kind: string };
    expect(again.kind).toBe('SHORT');
    await h.queue.idle();
    expect(h.runner.requests.findLast((r) => r.allowedTools.includes(SHORT_TOOL))!.prompt).toContain('  - 고친 첫 문장');
  });

  test('세로로 찍어 겹친 글이 있으면 두 번까지 돌려주고, 남으면 그대로 둔다', async () => {
    let looks = 0;
    const answers: boolean[] = [];
    const { view } = await setup({
      inspectEpisode: async (o) => {
        const seen = await fakeInspect(o);
        if (o.cover.tall !== true) {
          return seen;
        }
        looks++;
        const finding = { scene: 'short-1', beat: 1, kind: 'OVERLAP' as const, reason: '겹칩니다.', suggestion: '줄인다.', still: null };
        return { ...seen, findings: [finding] };
      },
      short: async (req, tools) => {
        for (let i = 0; i < 3; i++) {
          await fakeShort(req, tools).then(
            () => answers.push(true),
            () => answers.push(false),
          );
        }
      },
    });
    // 저장한 뒤에는 다른 세션의 검증이 같은 지적을 두 번 더 고치게 하고, 그래도 남으면 사람에게 보인다
    expect(answers.slice(0, 3)).toEqual([false, false, true]);
    expect(answers).toHaveLength(9);
    expect(looks).toBe(9);
    expect(view().short).toMatchObject({ state: 'READY', video: { issues: ['1번째 문장: 겹칩니다.'] } });
  });

  test('다른 세션이 쇼츠를 보고, 지적하면 고쳐 다시 보고, 두 번 고쳐도 남으면 사람에게 보이고 자동 업로드를 미룬다', async () => {
    let left = 1;
    const review: NonNullable<HarnessOptions['review']> = async (req, tools) => {
      expect(req.prompt).toContain('outputs/episodes/1/short/review/short-2-1.jpg');
      const seen = ['short-1', 'short-2'].map((scene) => ({ scene, what: '칩' }));
      const finding = { scene: 'short-2', beat: 1, kind: 'MISMATCH', reason: '아직 쌓이지 않았습니다.', suggestion: '늘린다.' };
      await tools.call(REVIEW_TOOL, { summary: '봤습니다.', seen, findings: left-- > 0 ? [finding] : [], opinions: [] });
    };
    const fixed = await setup({ review }, { approvePublish: false });
    const asks = h.runner.requests.filter((r) => r.allowedTools.includes(SHORT_TOOL)).map((r) => r.prompt);
    expect(asks).toHaveLength(2);
    expect(asks[1]).toContain('아직 쌓이지 않았습니다.');
    expect(asks[1]).toContain('"sceneId":"ram"');
    expect(fixed.view().short!.video!.issues).toEqual([]);
    expect(uploads(fixed.google)).toHaveLength(2);
    await h.close();

    left = 9;
    const stuck = await setup({ review }, { approvePublish: false });
    expect(h.runner.requests.filter((r) => r.allowedTools.includes(SHORT_TOOL))).toHaveLength(3);
    expect(stuck.view()).toMatchObject({
      status: 'RENDERED',
      short: { state: 'READY', video: { issues: ['3번째 문장: 아직 쌓이지 않았습니다.'] } },
    });
    expect(uploads(stuck.google)).toHaveLength(0);
    await h.close();

    await setup({ review }, { checkVideo: false });
    expect(h.runner.requests.some((r) => r.allowedTools.includes(REVIEW_TOOL))).toBe(false);
  });

  test('본편의 긴 움직임이 다 들어가지 않는 박자는 저장하지 않고 얼마나 늘릴지 알려 준다', async () => {
    const pose = { from: [0, 3, 12], to: [0, 1, 0] };
    const lid = { id: 'lid', shape: 'box', at: [0, 'go(stack, 1, 11)', 0], size: [2, 2, 2] };
    const world = { kind: 'custom', model: { idea: '탑', parts: [lid], shots: [{ name: 'stack', start: pose, end: pose }] } };
    const tower = parseEpisodeVisual({
      title: '탑',
      scenes: [{ id: 'tower', heading: null, world, beats: [{ say: '쌓입니다', shot: 'stack' }] }],
    });
    const texts: string[] = [];
    await setup(
      {
        short: async (_req, tools) => {
          const beat = (say: string, hold: number) => ({ say, note: '예시', shot: 'stack', overlay: null, hold });
          const scenes = Array.from({ length: 5 }, () => ({ sceneId: 'tower', beats: [beat('층층이 쌓습니다', 1.5)] }));
          const titles = ['하나', '둘'].map((title) => ({ title, why: '짧습니다.' }));
          texts.push(JSON.stringify(await tools.call(SHORT_TOOL, { titles, scenes })));
        },
      },
      {},
      [],
      tower,
    );
    expect(texts[0]).toContain('short-1 의 샷 stack: 움직임이 끝나는 데 12.0초가 걸리는데');
  });

  test('본편을 고치면 만들던 쇼츠를 버린다', async () => {
    const { id, view } = await setup();
    h.episodes.makeShort(id);
    h.episodes.editVisual(id, { ...VISUAL, title: '고침' });
    expect(view().short).toBeNull();
    await h.queue.idle();
    expect((view() satisfies EpisodeView).short).toBeNull();
  });
});
