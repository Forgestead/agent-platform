import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import type { EpisodeView } from '../src/api/lecture.ts';
import type { EpisodeVisual } from '../src/api/visual.ts';
import { READ_RULES } from '../src/jobs/kinds.ts';
import { episodeDir } from '../src/lecture/episode-view.ts';
import type { RenderThumbnails } from '../src/render/thumbnail.ts';
import { shellStatus } from '../src/shell/status.ts';
import { KIT_TOOL } from '../src/tools/kit-tools.ts';
import { fakeGoogle, type GoogleRoute } from './support/fake-google.ts';
import { fakeKit, type Harness, harness, type HarnessOptions } from './support/harness.ts';
import { BASE, client, ORIGIN } from './support/http.ts';
import { splitInto } from './support/topics.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const env = {
  VIDEO_AGENT_GOOGLE_CLIENT_ID: 'client-1.apps.googleusercontent.com',
  VIDEO_AGENT_GOOGLE_CLIENT_SECRET: 'secret-1',
  VIDEO_AGENT_BROWSER: process.execPath,
  VIDEO_AGENT_FFMPEG: '/없는/ffmpeg',
};

const beat = (say: string) => ({ say, show: [], focus: [], hide: [] });
const VISUAL: EpisodeVisual = {
  title: '전원을 끄면',
  scenes: [
    { id: 'one', heading: '시작', elements: [], beats: [beat('안녕하세요'), beat('꺼집니다')] },
    { id: 'two', heading: '끝', elements: [], beats: [beat('끝입니다')] },
  ],
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/** 그린 그림을 파일로 두는 가짜. n 번째 그림은 `t<n>.jpg`, 크기 100n. */
function drawer() {
  const drawn: string[] = [];
  const renderThumbnails: RenderThumbnails = ({ designs, outDir }) => {
    mkdirSync(outDir, { recursive: true });
    return Promise.resolve(
      designs.map((d) => {
        const name = `t${drawn.push(`${d.text}@${d.sceneId}:${d.beat}`)}.jpg`;
        writeFileSync(join(outDir, name), new Uint8Array(100 * drawn.length));
        return name;
      }),
    );
  };
  return { drawn, renderThumbnails };
}

async function setup(
  options: HarnessOptions = {},
  routes: GoogleRoute[] = [],
  settings: { approvePublish?: boolean; autoUpload?: boolean } = {},
) {
  const google = fakeGoogle(routes);
  const { drawn, renderThumbnails } = drawer();
  h = harness({ env, fetch: google.fetch, start: true, renderThumbnails, ...options });
  const state = new URL(h.youtube.startConnect()).searchParams.get('state')!;
  await h.youtube.finishConnect('code-1', state);
  const p = h.projects.create('3주차', { category: 'LECTURE' });
  h.projects.setLectureSettings(p.id, { course: '운영체제', ...settings });
  const [row] = splitInto(h, p.id, [{ title: '전원', goal: '왜 사라지는지 안다.', covers: ['4'], targetSec: 180 }]);
  const dir = join(h.projects.dirOf(p.id), episodeDir(1));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'episode.mp4'), new Uint8Array(1000));
  writeFileSync(join(dir, 'captions.srt'), '1\n00:00:00,000 --> 00:00:01,000\n안녕하세요\n');
  writeFileSync(join(dir, 'poster.png'), new Uint8Array(200));
  h.episodes.saveVisual(row!.id, VISUAL);
  h.episodes.rendered(row!.id, 120);
  await h.queue.idle();
  const id = row!.id;
  const view = () => h.episodes.view(h.episodes.get(id));
  return { google, drawn, projectId: p.id, id, view, c: client(h) };
}

const uploads = (google: ReturnType<typeof fakeGoogle>) =>
  google
    .find((c) => c.url.includes('/upload/youtube/v3/videos'))
    .map((c) => (JSON.parse(c.body!) as { snippet: { title: string; description: string; tags: string[] } }).snippet);
const turns = () => shellStatus(h).turns.map((t) => [t.ask, t.href]);

describe('공개 준비', () => {
  test('영상이 나오면 후보를 만들고, 사람이 고르기 전에는 업로드하지 않는다. 고른 것으로 업로드한다', async () => {
    const { google, drawn, projectId, id, view, c } = await setup();
    expect(view()).toMatchObject({ status: 'RENDERED', kit: { thumbnail: 0, title: 0, ownImageUrl: null } });
    expect(view().kit!.thumbnails.map((t) => t.url)[1]).toBe(`/api/projects/${projectId}/files/outputs/episodes/1/thumbs/t2.jpg`);
    expect(drawn).toHaveLength(3);
    expect(uploads(google)).toHaveLength(0);
    expect(turns()).toEqual([['썸네일, 제목 확인', `/projects/${projectId}/videos/${id}/publish`]]);
    expect(h.projects.summary(h.projects.get(projectId)).lecture).toMatchObject({ waiting: 1, failed: 0 });

    const req = h.runner.requests.find((r) => r.allowedTools.includes(KIT_TOOL))!;
    expect([...req.allowedTools]).toEqual([...READ_RULES, KIT_TOOL]);
    expect(req).toMatchObject({ permissionMode: 'dontAsk', resumeSessionId: null });
    expect(req.appendSystemPrompt).toContain('2. 꺼집니다');

    const patched = await c.json('PUT', `/api/episodes/${id}/kit`, {
      thumbnail: 1,
      title: 1,
      titles: ['하나', ' 전원을  끄면 사라지는 이유 ', '셋'],
      description: '왜 사라질까요?',
      tags: ['#RAM', 'SSD', 'RAM'],
    });
    expect((await patched.json()) as EpisodeView).toMatchObject({ kit: { thumbnail: 1, title: 1, tags: ['RAM', 'SSD'] } });
    expect((await c.json('POST', `/api/episodes/${id}/upload`)).status).toBe(200);
    await h.queue.idle();
    expect(view()).toMatchObject({ status: 'UPLOADED', youtube: { privacy: 'private' } });
    const [sent] = uploads(google);
    expect(sent!.title).toContain('전원을 끄면 사라지는 이유');
    expect(sent!.description).toStartWith('왜 사라질까요?');
    expect(sent!.tags).toEqual(['RAM', 'SSD', '운영체제']);
    expect(google.find((x) => x.url.includes('thumbnails/set'))[0]!.bytes).toBe(200);
  });

  test('확인을 끄면 첫 후보로 바로 업로드하고, 자동 업로드까지 끄면 기다린다', async () => {
    const { google, view } = await setup({}, [], { approvePublish: false });
    expect(view().status).toBe('UPLOADED');
    expect(uploads(google)[0]!.title).toContain('전원을 끄면');
    await h.close();
    const off = await setup({}, [], { approvePublish: false, autoUpload: false });
    expect(off.view()).toMatchObject({ status: 'RENDERED', kit: { title: 0 } });
  });

  test('일부만 다시 만들면 나머지와 고친 것은 그대로다', async () => {
    const { drawn, id, view, c } = await setup();
    await c.json('PUT', `/api/episodes/${id}/kit`, { thumbnail: 2, title: 1, description: '고친 설명' });
    const before = view().kit!;
    expect((await c.json('POST', `/api/episodes/${id}/kit`, { part: 'titles' })).status).toBe(202);
    expect(view().status).toBe('PREPARING');
    expect((await c.json('POST', `/api/episodes/${id}/upload`)).status).toBe(409);
    expect((await c.json('PUT', `/api/episodes/${id}/kit`, { title: 0 })).status).toBe(409);
    await h.queue.idle();
    expect(view().kit).toMatchObject({ thumbnails: before.thumbnails, thumbnail: 2, title: 0, description: '고친 설명' });
    expect(view().kit!.titles[0]!.title).toEndWith('다시');
    expect(h.runner.requests.at(-1)!.prompt).toContain('둘째 제목');

    await c.json('POST', `/api/episodes/${id}/kit`, { part: 'thumbnails' });
    await h.queue.idle();
    expect(drawn).toHaveLength(6);
    expect(view().kit).toMatchObject({ thumbnail: 0, description: '고친 설명' });
    expect(view().kit!.titles[0]!.title).toEndWith('다시');
  });

  test('썸네일의 문구와 장면을 바꿔 다시 그리고, 직접 넣은 그림도 쓴다', async () => {
    const { google, drawn, id, view, c } = await setup();
    const put = (index: string, body: unknown) => c.json('PUT', `/api/episodes/${id}/kit/thumbnails/${index}`, body);
    expect((await put('1', { text: '새 문구', sceneId: 'two', beat: 1 })).status).toBe(200);
    expect(drawn.at(-1)).toBe('새 문구@two:1');
    expect(view().kit).toMatchObject({
      thumbnail: 1,
      thumbnails: [{ file: 't1.jpg' }, { text: '새 문구', file: 't4.jpg' }, { file: 't3.jpg' }],
    });
    for (const [index, body] of [
      ['1', { text: '새 문구', sceneId: 'two', beat: 2 }],
      ['1', { text: '한 줄이 너무 길어서 안 들어가는 문구', sceneId: 'two', beat: 1 }],
      ['7', { text: '새 문구', sceneId: 'two', beat: 1 }],
      ['x', { text: '새 문구', sceneId: 'two', beat: 1 }],
    ] as const) {
      expect((await put(index, body)).status).toBe(400);
    }
    expect(drawn).toHaveLength(4);

    expect((await c.json('PUT', `/api/episodes/${id}/kit`, { thumbnail: null })).status).toBe(400);
    const image = (bytes: Uint8Array, type: string) =>
      c.handler(
        new Request(`${BASE}/api/episodes/${id}/kit/image`, {
          method: 'PUT',
          headers: { Origin: ORIGIN, 'Content-Type': type, 'Content-Length': String(bytes.length) },
          body: new Uint8Array(bytes),
        }),
      );
    expect((await image(PNG, 'image/gif')).status).toBe(400);
    expect((await image(PNG, 'image/png')).status).toBe(200);
    expect(view().kit).toMatchObject({ thumbnail: null, ownImageUrl: expect.stringContaining('thumbnail-custom.png?v=') });
    h.episodes.upload(id);
    await h.queue.idle();
    expect(google.find((x) => x.url.includes('thumbnails/set'))[0]!.headers.get('content-type')).toBe('image/png');
  });

  test('도구는 없는 장면, 긴 문구, 겹친 제목을 거절한다. 끝내 남기지 않으면 이유를 남기고 영상은 그대로 업로드할 수 있다', async () => {
    const out: string[] = [];
    const { google, projectId, id, view } = await setup({
      kit: async (_req, tools) => {
        const thumb = { text: '전부\n사라진다', sceneId: 'none', beat: 1, why: '이유' };
        const answer = await tools.call(KIT_TOOL, {
          thumbnails: [
            thumb,
            { ...thumb, sceneId: 'two', beat: 2 },
            { ...thumb, sceneId: 'one', text: '한 줄이 너무 길어서 안 들어가는 문구' },
          ],
          titles: ['같은 제목', '같은 제목', '다른 제목'].map((title) => ({ title, why: '이유' })),
          description: '설명',
          tags: ['가', '나', '다'],
        });
        out.push(JSON.stringify(answer));
      },
    });
    expect(out[0]).toContain('「none」의 박자 1');
    expect(out[0]).toContain('「two」의 박자 2');
    expect(out[0]).toContain('썸네일 3');
    expect(out[0]).toContain('제목 후보가 겹칩니다');
    expect(view()).toMatchObject({ status: 'RENDERED', kit: null, error: expect.stringContaining('후보를 남기지') });
    expect(h.projects.summary(h.projects.get(projectId)).lecture).toMatchObject({
      waiting: 0,
      next: { kind: 'start', text: '공개 준비' },
    });
    h.episodes.upload(id);
    await h.queue.idle();
    expect(uploads(google)[0]!.title).toContain('전원을 끄면');
  });

  test('유튜브를 연결하지 않았으면 저절로 만들지 않고, 화면을 다시 쓰면 앞 후보를 버린다', async () => {
    const { id, view } = await setup();
    h.episodes.saveVisual(id, VISUAL);
    expect(view().kit).toBeNull();
    await h.youtube.disconnect();
    h.episodes.rendered(id, 120);
    expect(view()).toMatchObject({ status: 'RENDERED', kit: null });
    h.episodes.prepare(id);
    await h.queue.idle();
    expect(view().kit).not.toBeNull();
  });

  test('완성 파일을 넣은 편은 제목, 설명, 태그만 만든다', async () => {
    const { id, drawn, view, c } = await setup({ kit: fakeKit });
    h.episodes.ownVideoSet(id, 'own.mp4', 60);
    await h.queue.idle();
    expect(view().kit).toMatchObject({ thumbnails: [], thumbnail: null, title: 0 });
    expect(drawn).toHaveLength(3);
    expect((await c.json('POST', `/api/episodes/${id}/kit`, { part: 'thumbnails' })).status).toBe(409);
  });

  test('유튜브가 거절한 썸네일을 다시 넣는다(화면에서만)', async () => {
    const block = { on: true };
    const { id, view, c } = await setup({}, [
      (x) =>
        block.on && x.url.includes('thumbnails/set')
          ? Response.json({ error: { errors: [{ reason: 'forbidden' }] } }, { status: 403 })
          : undefined,
    ]);
    h.episodes.upload(id);
    await h.queue.idle();
    expect(view().youtube?.thumbnailError).not.toBeNull();
    block.on = false;
    expect((await c.json('POST', `/api/episodes/${id}/thumbnail/apply`)).status).toBe(200);
    expect(view().youtube?.thumbnailError).toBeNull();
  });
});
