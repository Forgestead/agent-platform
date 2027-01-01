import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import type { ChannelUploads } from '../src/api/lecture.ts';
import type { PerformanceView } from '../src/api/performance.ts';
import { episodeDir } from '../src/lecture/episode-view.ts';
import { durationSec } from '../src/youtube/youtube-client.ts';
import { fakeGoogle, type FakeUpload, googleError, type GoogleRoute } from './support/fake-google.ts';
import { type Harness, harness } from './support/harness.ts';
import { BASE, client } from './support/http.ts';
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

const TRIP: FakeUpload = {
  id: 'trip-0001',
  snippet: {
    title: '제주 여행',
    publishedAt: '2024-05-01T00:00:00Z',
    thumbnails: { medium: { url: 'https://i.ytimg.com/vi/trip/m.jpg' } },
  },
  status: { privacyStatus: 'public', uploadStatus: 'processed', license: 'youtube' },
  statistics: { viewCount: '900', likeCount: '40' },
  contentDetails: { duration: 'PT1H2M3S' },
};
const DRAFT: FakeUpload = {
  id: 'draft_0002',
  snippet: { title: '아직 비공개', publishedAt: '2025-05-01T00:00:00Z' },
  status: { privacyStatus: 'private', uploadStatus: 'uploaded' },
};

async function connected(routes: GoogleRoute[] = [], uploads: readonly FakeUpload[] = [TRIP, DRAFT]) {
  const google = fakeGoogle(routes, uploads);
  h = harness({ env, fetch: google.fetch, start: true });
  await h.youtube.finishConnect('code-1', new URL(h.youtube.startConnect()).searchParams.get('state')!);
  const c = client(h);
  const list = async () => (await (await c.get('/api/channel/uploads')).json()) as ChannelUploads;
  return { google, c, list };
}

/** 이 플랫폼에서 올린 영상 하나(`vid1`). */
async function uploadHere(): Promise<number> {
  const p = h.projects.create('3주차 RAID', { category: 'LECTURE' });
  h.projects.setLectureSettings(p.id, { approvePublish: false });
  const [row] = splitInto(h, p.id, [{ title: 'RAID-0', goal: '줄무늬', covers: ['4'], targetSec: 180 }]);
  const dir = join(h.projects.dirOf(p.id), episodeDir(1));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'episode.mp4'), new Uint8Array(1000));
  h.episodes.saveVisual(row!.id, {
    title: 'RAID-0 한 번에 보기',
    scenes: [{ id: 's', heading: '시작', elements: [], beats: [{ say: '안녕하세요', show: [], focus: [], hide: [] }] }],
  });
  h.episodes.rendered(row!.id, 200, [{ start: 0, title: '시작' }]);
  // 영상이 나오면 자동으로 올라간다
  await h.queue.idle();
  return row!.id;
}

describe('유튜브에서 직접 올린 영상', () => {
  test('업로드 재생목록을 끝까지 읽어 새것부터 주고, 이 플랫폼에서 올린 것은 뺀다', async () => {
    const { google, list } = await connected();
    await uploadHere();
    const { subscribers, videos } = await list();
    expect(subscribers).toBe(1280);
    expect(videos.map((v) => v.youtube.videoId)).toEqual(['draft_0002', 'trip-0001']);
    expect(videos[0]).toMatchObject({ videoSec: null, thumbnailUrl: null, state: 'processing', youtube: { schedulable: true } });
    expect(videos[1]).toMatchObject({
      title: '제주 여행',
      videoSec: 3723,
      thumbnailUrl: 'https://i.ytimg.com/vi/trip/m.jpg',
      state: null,
      youtube: { privacy: 'public', schedulable: false, publishAt: null, uploadedAt: Date.parse('2024-05-01T00:00:00Z') },
      stats: { views: 900, likes: 40, watchMinutes: 40, avgViewPct: 47.5 },
    });
    // 분석은 가장 먼저 올린 날부터 묻는다
    const report = google.find((x) => x.url.startsWith('https://youtubeanalytics')).at(-1)!;
    expect(new URL(report.url).searchParams.get('startDate')).toBe('2024-05-01');
  });

  test('영상이 없는 채널은 빈 목록이고, 분석을 못 읽어도 조회수는 준다', async () => {
    const none = await connected([(x) => (x.url.includes('/playlistItems?') ? googleError(404, 'playlistNotFound') : undefined)]);
    expect((await none.list()).videos).toEqual([]);
    await h.close();
    const some = await connected([(x) => (x.url.startsWith('https://youtubeanalytics') ? googleError(403, 'forbidden') : undefined)]);
    expect((await some.list()).videos[1]!.stats).toMatchObject({ views: 900, watchMinutes: null });
  });

  test('공개 범위, 제목, 설명을 유튜브에서 고치고 다른 값은 지킨다', async () => {
    const { google, c, list } = await connected();
    expect((await c.json('PUT', '/api/channel/videos/trip-0001/privacy', { privacy: 'private' })).status).toBe(200);
    expect((await list()).videos[1]!.youtube.privacy).toBe('private');
    const sent = JSON.parse(google.find((x) => x.method === 'PUT' && x.url.endsWith('part=status')).at(-1)!.body!);
    expect(sent).toMatchObject({ id: 'trip-0001', status: { privacyStatus: 'private', license: 'youtube' } });

    const text = await c.json('PUT', '/api/channel/videos/trip-0001/youtube-text', { title: '새 <제목>', description: '설명' });
    expect(await text.json()).toEqual({ title: '새 ‹제목›', description: '설명' });
    const snippet = JSON.parse(google.find((x) => x.method === 'PUT' && x.url.endsWith('part=snippet')).at(-1)!.body!);
    expect(snippet).toMatchObject({ id: 'trip-0001', snippet: { categoryId: '27', tags: ['운영체제'] } });
    expect((await c.json('PUT', '/api/channel/videos/trip-0001/youtube-text', { title: ' ', description: '' })).status).toBe(400);
  });

  test('아동용 표시를 정하지 않은 영상을 고칠 때 대신 정하지 않는다', async () => {
    const { google, c } = await connected([
      (x) =>
        x.url.includes('/videos?part=status&id=')
          ? Response.json({ items: [{ id: 'trip-0001', status: { privacyStatus: 'public' } }] })
          : undefined,
    ]);
    await c.json('PUT', '/api/channel/videos/trip-0001/privacy', { privacy: 'unlisted' });
    const put = google.find((x) => x.method === 'PUT').at(-1)!;
    expect(JSON.parse(put.body!).status).toEqual({ privacyStatus: 'unlisted' });
  });

  test('비공개 영상만 예약하고, 지난 시각과 공개한 영상은 보내지 않는다', async () => {
    const { google, c, list } = await connected();
    const at = Date.now() + HOUR;
    const schedule = (id: string, publishAt: number | null) => c.json('PUT', `/api/channel/videos/${id}/schedule`, { publishAt });
    expect((await schedule('draft_0002', null)).status).toBe(409);
    expect((await schedule('draft_0002', Date.now() - 1)).status).toBe(400);
    expect((await schedule('trip-0001', at)).status).toBe(409);
    expect(google.find((x) => x.method === 'PUT')).toHaveLength(0);
    expect((await schedule('draft_0002', at)).status).toBe(200);
    expect((await list()).videos[0]!.youtube.publishAt).toBe(at);
    expect((await schedule('draft_0002', null)).status).toBe(200);
    expect((await list()).videos[0]!.youtube.publishAt).toBeNull();
  });

  test('유튜브가 거절한 이유를 화면에 전한다', async () => {
    const { c } = await connected([(x) => (x.method === 'PUT' ? googleError(400, 'invalidPublishAt') : undefined)]);
    const res = await c.json('PUT', '/api/channel/videos/draft_0002/schedule', { publishAt: Date.now() + HOUR });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { result: string }).result).toContain('한 번이라도 공개한 영상은 예약할 수 없습니다');
  });

  test('썸네일을 넣고, 유튜브가 거절하면 이유를 준다', async () => {
    let deny = false;
    const { google, c } = await connected([(x) => (deny && x.url.includes('/thumbnails/set') ? googleError(403, 'forbidden') : undefined)]);
    const put = (type: string) =>
      c.handler(
        new Request(`${BASE}/api/channel/videos/trip-0001/thumbnail`, {
          method: 'PUT',
          headers: { Origin: BASE, 'Content-Type': type },
          body: new Uint8Array(300),
        }),
      );
    expect((await put('image/gif')).status).toBe(400);
    expect(await (await put('image/png')).json()).toEqual({ error: null });
    expect(google.find((x) => x.url.includes('/thumbnails/set')).at(-1)).toMatchObject({ bytes: 300 });
    deny = true;
    expect(((await (await put('image/png')).json()) as { error: string }).error).toContain('권한');
  });

  test('성과는 공개한 영상만 준다', async () => {
    const { c } = await connected();
    const view = (await (await c.get('/api/channel/videos/trip-0001/performance')).json()) as PerformanceView;
    expect(view).toMatchObject({ views: 900, avgViewPct: 47.5, videoSec: 3723 });
    expect(view.retention).toHaveLength(100);
    expect(view.drops[0]!.chapter).toBeNull();
    expect((await c.get('/api/channel/videos/draft_0002/performance')).status).toBe(409);
  });

  test('이 플랫폼에서 올린 영상, 화면 밖의 요청, 이상한 id 는 거절하고, 연결이 없으면 409', async () => {
    const { google, c } = await connected();
    await uploadHere();
    const puts = google.find((x) => x.method === 'PUT').length;
    expect((await c.json('PUT', '/api/channel/videos/vid1/privacy', { privacy: 'public' })).status).toBe(409);
    expect((await c.get('/api/channel/videos/a%26b/youtube-text')).status).toBe(400);
    const outside = new Request(`${BASE}/api/channel/videos/trip-0001/privacy`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ privacy: 'private' }),
    });
    expect((await c.handler(outside)).status).toBeGreaterThanOrEqual(400);
    expect(google.find((x) => x.method === 'PUT')).toHaveLength(puts);
    await h.youtube.disconnect();
    expect((await c.get('/api/channel/uploads')).status).toBe(409);
  });

  test('유튜브의 길이 표기', () => {
    expect(['PT45S', 'PT10M', 'P1DT1S', 'P0D', undefined].map(durationSec)).toEqual([45, 600, 86_401, null, null]);
  });
});
