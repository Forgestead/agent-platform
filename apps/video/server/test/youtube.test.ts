import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';

import type { ChannelVideo, EpisodeView, VideoStats, YouTubeStatus } from '../src/api/lecture.ts';
import type { EpisodeVisual } from '../src/api/visual.ts';
import { episode } from '../src/db/schema.ts';
import { episodeDir } from '../src/lecture/episode-view.ts';
import { episodeMeta, singleMeta, ytTitle } from '../src/youtube/video-meta.ts';
import { fakeGoogle, googleError, type GoogleRoute } from './support/fake-google.ts';
import { type Harness, harness } from './support/harness.ts';
import { BASE, client } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const env = {
  VIDEO_AGENT_GOOGLE_CLIENT_ID: 'client-1.apps.googleusercontent.com',
  VIDEO_AGENT_GOOGLE_CLIENT_SECRET: 'secret-1',
  // 썸네일 줄이기에 ffmpeg 를 찾지 않게(작은 poster.png 를 그대로 보낸다)
  VIDEO_AGENT_FFMPEG: '/없는/ffmpeg',
};

const VISUAL: EpisodeVisual = {
  title: 'RAID-0 <Striping> 한 번에 보기',
  scenes: [{ id: 's', heading: '시작', elements: [], beats: [{ say: '안녕하세요', show: [], focus: [], hide: [] }] }],
};

function setup(routes: GoogleRoute[] = []) {
  const google = fakeGoogle(routes);
  h = harness({ env, fetch: google.fetch, start: true });
  return google;
}

async function connect(): Promise<void> {
  const state = new URL(h.youtube.startConnect()).searchParams.get('state')!;
  await h.youtube.finishConnect('code-1', state);
}

/** 토큰을 새로 받으려 하면 끊겼다고 답한다. */
const revoked: GoogleRoute = (c) =>
  c.url.includes('/token') && c.body?.includes('refresh_token')
    ? Response.json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, { status: 400 })
    : undefined;

/** 영상이 나온 편 하나(파일까지). */
function renderedEpisode(course: string | null = '운영체제'): { projectId: number; episodeId: number } {
  const p = h.projects.create('3주차 RAID', { category: 'LECTURE' });
  h.projects.setLectureSettings(p.id, { course, approvePublish: false });
  const [row] = h.episodes.replaceTopics(p.id, [{ title: 'RAID-0', goal: '줄무늬 배치를 안다.', covers: ['4'], targetSec: 180 }]);
  const dir = join(h.projects.dirOf(p.id), episodeDir(1));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'episode.mp4'), new Uint8Array(1000));
  writeFileSync(join(dir, 'captions.srt'), '1\n00:00:00,000 --> 00:00:01,000\n안녕하세요\n');
  writeFileSync(join(dir, 'poster.png'), new Uint8Array(200));
  h.episodes.saveVisual(row!.id, VISUAL);
  return { projectId: p.id, episodeId: row!.id };
}

describe('유튜브 연결', () => {
  test('동의 화면 주소는 PKCE S256, 루프백 받기, 권한 둘을 싣고, 받은 코드로 채널을 저장한다', async () => {
    const google = setup();
    const url = new URL(h.youtube.startConnect());
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('redirect_uri')).toBe(`http://127.0.0.1:${h.config.port}/api/youtube/callback`);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toContain('youtube.force-ssl');
    expect(url.searchParams.get('scope')).toContain('yt-analytics.readonly');

    const res = await client(h).get(`/api/youtube/callback?code=c1&state=${url.searchParams.get('state')}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('강의 채널');
    const token = google.find((c) => c.url.includes('/token'))[0]!;
    const form = new URLSearchParams(token.body!);
    expect(form.get('code_verifier')?.length).toBeGreaterThanOrEqual(43);
    expect(form.get('grant_type')).toBe('authorization_code');

    const status = (await (await client(h).get('/api/youtube')).json()) as YouTubeStatus;
    expect(status).toEqual({ configured: true, connected: true, lost: false, channelId: 'UC123', channelTitle: '강의 채널' });
    expect(JSON.stringify(status)).not.toContain('refresh');
  });

  test('모르는 state 는 거절하고, 클라이언트가 없으면 연결 단추가 안내만 한다', async () => {
    setup();
    const res = await client(h).get(`${'/api/youtube/callback'}?code=c1&state=nope`);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('다시');
    await h.close();

    h = harness({ fetch: fakeGoogle().fetch });
    const connect = await client(h).json('POST', '/api/youtube/connect');
    expect(connect.status).toBe(409);
    expect(((await connect.json()) as { result: string }).result).toContain('설정 화면');
  });

  test('새로 고침 토큰이 취소되었으면 연결을 지운다', async () => {
    setup([revoked]);
    await connect();
    // 연결 때 받은 접근 토큰을 버려 새로 고침을 부르게 한다
    (h.youtube as unknown as { access: null }).access = null;
    await expect(h.youtube.api().myChannel()).rejects.toThrow('다시 연결');
    expect(h.youtube.status()).toMatchObject({ connected: false, lost: true });
  });

  test('상태를 읽으면 끊겼는지 확인해 알리고, 다시 연결하거나 직접 끊으면 끊김 표시가 없다', async () => {
    setup([revoked]);
    await connect();
    (h.youtube as unknown as { access: null }).access = null;
    const seen: string[] = [];
    h.records.subscribe((change) => seen.push(change.what));

    await client(h).get('/api/youtube');
    await h.youtube.check();
    expect(seen).toEqual(['youtube']);
    expect((await (await client(h).get('/api/youtube')).json()) as YouTubeStatus).toMatchObject({ connected: false, lost: true });

    await connect();
    expect(h.youtube.status()).toMatchObject({ connected: true, lost: false });
    await h.youtube.disconnect();
    expect(h.youtube.status()).toMatchObject({ connected: false, lost: false });
  });

  test('인터넷이 안 되는 것으로는 연결을 지우지 않는다', async () => {
    setup([(c) => (c.url.includes('/token') && c.body?.includes('refresh_token') ? new Response('', { status: 503 }) : undefined)]);
    await connect();
    (h.youtube as unknown as { access: null }).access = null;
    await h.youtube.check();
    expect(h.youtube.status()).toMatchObject({ connected: true, lost: false });
  });
});

describe('유튜브 올리기', () => {
  test('영상이 나오면 비공개로 올리고 자막, 썸네일, 과목 재생목록까지 넣는다', async () => {
    const google = setup();
    await connect();
    const { episodeId } = renderedEpisode();
    h.episodes.rendered(episodeId, 120, [
      { start: 0, title: '시작' },
      { start: 30, title: '배치' },
      { start: 70, title: '정리' },
    ]);
    await h.queue.idle();

    const view = h.episodes.view(h.episodes.get(episodeId));
    expect(view.status).toBe('UPLOADED');
    expect(view.youtube).toMatchObject({ videoId: 'vid1', privacy: 'private', url: 'https://youtu.be/vid1', thumbnailError: null });

    const start = google.find((c) => c.url.includes('/upload/youtube/v3/videos'))[0]!;
    const resource = JSON.parse(start.body!) as { snippet: { title: string; description: string }; status: Record<string, unknown> };
    expect(resource.status['privacyStatus']).toBe('private');
    expect(resource.snippet.title).toBe('RAID-0 ‹Striping› 한 번에 보기');
    expect(resource.snippet.description).toContain('0:00 시작\n0:30 배치\n1:10 정리');
    expect(start.headers.get('x-upload-content-length')).toBe('1000');
    expect(google.find((c) => c.method === 'PUT' && c.url.startsWith('https://upload.example'))[0]!.bytes).toBe(1000);
    expect(google.find((c) => c.url.includes('/captions'))[0]!.body).toContain('안녕하세요');
    expect(google.find((c) => c.url.includes('/thumbnails/set?videoId=vid1'))).toHaveLength(1);
    const playlist = google.find((c) => c.url.includes('/youtube/v3/playlists'))[0]!;
    expect(JSON.parse(playlist.body!).snippet.title).toBe('운영체제');
    expect(JSON.parse(google.find((c) => c.url.includes('/playlistItems'))[0]!.body!).snippet.playlistId).toBe('PL1');

    // 같은 과목의 다음 강의는 재생목록을 다시 만들지 않는다
    const second = renderedEpisode();
    h.episodes.rendered(second.episodeId, 120);
    await h.queue.idle();
    expect(google.find((c) => c.url.includes('/youtube/v3/playlists'))).toHaveLength(1);
    expect(google.find((c) => c.url.includes('/playlistItems'))).toHaveLength(2);
  });

  test('업로드는 도는 대본 작업을 기다리지 않고, 앞선 업로드를 기다리는 동안은 대기 중이라고 알린다', async () => {
    const writing = Promise.withResolvers<void>();
    const sending = Promise.withResolvers<void>();
    const google = fakeGoogle([]);
    h = harness({
      env,
      start: true,
      respond: () => writing.promise,
      fetch: async (url, init) => {
        if (init?.method === 'PUT' && url.startsWith('https://upload.example')) {
          await sending.promise;
        }
        return google.fetch(url, init);
      },
    });
    await connect();
    const first = renderedEpisode();
    const second = renderedEpisode();
    const other = h.projects.create('다른 강의', { category: 'LECTURE' });
    const [topic] = h.episodes.replaceTopics(other.id, [{ title: '편', goal: '목표', covers: ['1'], targetSec: 180 }]);
    const script = h.episodes.write(topic!.id);
    // 공개 준비는 끝나 있고, 사람이 업로드를 누른다
    for (const { episodeId } of [first, second]) {
      h.database.db.update(episode).set({ status: 'RENDERED', videoSec: 120 }).where(eq(episode.id, episodeId)).run();
      h.episodes.upload(episodeId);
    }

    const seen = (id: number) => {
      const { status, uploadWaiting } = h.episodes.view(h.episodes.get(id));
      return { status, uploadWaiting };
    };
    expect(h.jobs.find(script.id)?.status).toBe('RUNNING');
    expect(seen(first.episodeId)).toEqual({ status: 'UPLOADING', uploadWaiting: false });
    expect(seen(second.episodeId)).toEqual({ status: 'UPLOADING', uploadWaiting: true });

    sending.resolve();
    await h.queue.idle('UPLOAD');
    expect(h.jobs.find(script.id)?.status).toBe('RUNNING');
    expect(seen(first.episodeId)).toEqual({ status: 'UPLOADED', uploadWaiting: false });
    expect(seen(second.episodeId)).toEqual({ status: 'UPLOADED', uploadWaiting: false });
    writing.resolve();
    await h.queue.idle();
  });

  test('주제를 다시 나누는 동안에는 업로드를 받지 않는다(편의 행이 바뀌어 올린 기록을 잃는다)', async () => {
    const google = fakeGoogle([]);
    h = harness({ env, fetch: google.fetch });
    const p = h.projects.create('강의', { category: 'LECTURE' });
    const [row] = h.episodes.replaceTopics(p.id, [{ title: '편', goal: '목표', covers: ['1'], targetSec: 180 }]);
    h.episodes.ownVideoSet(row!.id, 'own.mp4', 60);
    h.queue.submit('TOPICS', String(p.id), '주제 나누기', {});
    expect(() => h.episodes.upload(row!.id)).toThrow('주제 나누기');
    expect(h.episodes.get(row!.id).status).toBe('RENDERED');
  });

  test('큰 영상은 나눠 보내고, 유튜브가 받은 곳부터 이어 보낸다', async () => {
    const MB = 1024 * 1024;
    const ranges: (string | null)[] = [];
    const google = setup([
      (c) => {
        if (c.method !== 'PUT' || !c.url.startsWith('https://upload.example')) {
          return undefined;
        }
        ranges.push(c.headers.get('content-range'));
        // 첫 조각은 반만 받았다고 답한다
        return ranges.length === 1 ? new Response('', { status: 308, headers: { Range: `bytes=0-${16 * MB - 1}` } }) : undefined;
      },
    ]);
    await connect();
    const { projectId, episodeId } = renderedEpisode();
    writeFileSync(join(h.projects.dirOf(projectId), episodeDir(1), 'episode.mp4'), new Uint8Array(40 * MB));
    h.episodes.rendered(episodeId, 120);
    await h.queue.idle();
    expect(h.episodes.get(episodeId)).toMatchObject({ status: 'UPLOADED', youtubeId: 'vid1' });
    expect(ranges).toEqual([`bytes 0-${32 * MB - 1}/${40 * MB}`, `bytes ${16 * MB}-${40 * MB - 1}/${40 * MB}`]);
    expect(google.find((c) => c.url.includes('/upload/youtube/v3/videos'))).toHaveLength(1);
  });

  test('영상 뒤 단계가 실패해도 올린 것으로 남기고 이유를 적는다', async () => {
    setup([(c) => (c.url.includes('/thumbnails/set') ? googleError(403, 'forbidden') : undefined)]);
    await connect();
    const { episodeId } = renderedEpisode();
    h.episodes.rendered(episodeId, 120);
    await h.queue.idle();
    const view = h.episodes.view(h.episodes.get(episodeId));
    expect(view.status).toBe('UPLOADED');
    expect(view.youtube?.thumbnailError).toContain('권한');
  });

  test('연결하지 않았거나 자동 올리기를 끄면 올리지 않고, 올리기 실패는 편에 남는다', async () => {
    const google = setup([(c) => (c.url.includes('/upload/youtube/v3/videos') ? googleError(403, 'quotaExceeded') : undefined)]);
    const a = renderedEpisode();
    h.episodes.rendered(a.episodeId, 120);
    expect(h.episodes.get(a.episodeId).status).toBe('RENDERED');

    await connect();
    const b = renderedEpisode();
    h.projects.setLectureSettings(b.projectId, { autoUpload: false });
    h.episodes.rendered(b.episodeId, 120);
    await h.queue.idle();
    expect(h.episodes.get(b.episodeId).status).toBe('RENDERED');
    expect(google.find((c) => c.url.includes('/upload/'))).toHaveLength(0);

    const res = await client(h).json('POST', `/api/episodes/${b.episodeId}/upload`);
    expect(res.status).toBe(200);
    await h.queue.idle();
    const row = h.episodes.get(b.episodeId);
    expect(row.status).toBe('FAILED');
    expect(row.error).toContain('몫');
  });
});

describe('올린 영상 관리', () => {
  async function uploaded(google = setup()) {
    await connect();
    const ep = renderedEpisode();
    h.episodes.rendered(ep.episodeId, 120);
    await h.queue.idle();
    return { google, ...ep };
  }

  test('공개 단추는 status 를 통째로 보내 공개로 바꾸고, 화면이 아닌 요청은 거절한다', async () => {
    const { google, episodeId } = await uploaded();
    const c = client(h);
    const noPage = await c.handler(
      new Request(`${BASE}/api/episodes/${episodeId}/privacy`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ privacy: 'public' }),
      }),
    );
    expect(noPage.status).toBe(409);

    const res = await c.json('PUT', `/api/episodes/${episodeId}/privacy`, { privacy: 'public' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as EpisodeView).youtube?.privacy).toBe('public');
    const put = google.find((x) => x.method === 'PUT' && x.url.endsWith('/videos?part=status'))[0]!;
    expect(JSON.parse(put.body!).status).toMatchObject({ privacyStatus: 'public', selfDeclaredMadeForKids: false, license: 'youtube' });
  });

  test('제목, 설명 고치기는 분류와 태그를 지키고, 통계는 조회수와 시청 시간을 합친다', async () => {
    const { google, episodeId, projectId } = await uploaded();
    const c = client(h);
    const current = await c.get(`/api/episodes/${episodeId}/youtube-text`);
    expect(await current.json()).toEqual({ title: '옛 제목', description: '' });
    const res = await c.json('PUT', `/api/episodes/${episodeId}/youtube-text`, { title: '새 제목 <1>', description: '설명' });
    expect(await res.json()).toEqual({ title: '새 제목 ‹1›', description: '설명' });
    const put = google.find((x) => x.method === 'PUT' && x.url.endsWith('/videos?part=snippet'))[0]!;
    expect(JSON.parse(put.body!).snippet).toMatchObject({ title: '새 제목 ‹1›', categoryId: '27', tags: ['운영체제'] });

    const stats = (await (await c.get(`/api/projects/${projectId}/youtube/stats`)).json()) as VideoStats[];
    expect(stats).toEqual([
      {
        episodeId,
        videoId: 'vid1',
        views: 12,
        likes: 3,
        watchMinutes: 40,
        avgViewSec: 95,
        avgViewPct: 47.5,
        title: '유튜브 vid1',
        found: true,
      },
    ]);
  });

  test('채널은 모든 프로젝트의 업로드한 영상을 모으고, 유튜브에서 바뀐 공개 범위를 기록에 맞춘다', async () => {
    const seen = { privacy: 'private', missing: false };
    const google = setup([
      (call) =>
        call.url.includes('/videos?part=statistics')
          ? Response.json({
              items: seen.missing ? [] : [{ id: 'vid1', snippet: { title: '지금 제목' }, status: { privacyStatus: seen.privacy } }],
            })
          : undefined,
    ]);
    const { projectId, episodeId } = await uploaded(google);
    renderedEpisode('업로드 전');
    const c = client(h);
    const list = async () => (await (await c.get('/api/channel')).json()) as ChannelVideo[];
    const stats = async () => (await (await c.get('/api/channel/stats')).json()) as VideoStats[];
    expect(await list()).toMatchObject([
      {
        episodeId,
        projectId,
        projectName: '3주차 RAID',
        number: 1,
        course: '운영체제',
        playlistUrl: 'https://www.youtube.com/playlist?list=PL1',
        youtube: { videoId: 'vid1', privacy: 'private' },
      },
    ]);
    seen.privacy = 'public';
    expect(await stats()).toMatchObject([{ title: '지금 제목', found: true }]);
    expect((await list())[0]!.youtube.privacy).toBe('public');
    seen.missing = true;
    expect(await stats()).toMatchObject([{ title: null, found: false }]);

    // 연결을 끊어도 목록은 보이고, 통계만 거절한다
    await h.youtube.disconnect();
    expect(await list()).toHaveLength(1);
    expect((await c.get('/api/channel/stats')).status).toBe(409);
  });

  test('썸네일 바꾸기는 JPEG, PNG 만 받는다', async () => {
    const { google, episodeId } = await uploaded();
    const c = client(h);
    const put = (type: string) =>
      c.handler(
        new Request(`${BASE}/api/episodes/${episodeId}/thumbnail`, {
          method: 'PUT',
          headers: { Origin: BASE, 'Content-Type': type },
          body: new Uint8Array(300),
        }),
      );
    expect((await put('image/gif')).status).toBe(400);
    const ok = await put('image/jpeg');
    expect(ok.status).toBe(200);
    const thumbs = google.find((x) => x.url.includes('/thumbnails/set'));
    expect(thumbs.at(-1)!.headers.get('content-type')).toBe('image/jpeg');
    expect(thumbs.at(-1)!.bytes).toBe(300);
  });
});

describe('올릴 때의 제목과 설명', () => {
  test('사람이 만든 완성 파일은 AI 표시를 하지 않고, 영상 하나는 편 번호를 적지 않는다', () => {
    const base = { title: 'T', goal: '목표', course: null, chapters: [] };
    expect(singleMeta({ ...base, ownFile: null })).toMatchObject({ synthetic: true, mime: 'video/mp4', tags: [] });
    expect(singleMeta({ ...base, ownFile: 'own.mov' })).toMatchObject({ description: '목표', synthetic: false, mime: 'video/quicktime' });
    const part = episodeMeta({ ...base, number: 2, course: '운영체제', lecture: '3주차', ownFile: 'own.webm' });
    expect(part).toMatchObject({ description: '목표\n\n운영체제, 3주차 2편', synthetic: false, mime: 'video/webm' });
  });

  test('제목은 100자, 꺾쇠는 바꾸고 챕터가 셋 미만이면 설명에 넣지 않는다', () => {
    expect([...ytTitle('가'.repeat(150))]).toHaveLength(100);
    const meta = episodeMeta({ title: 'T', goal: '목표', number: 2, course: '운영체제', lecture: '3주차', chapters: [], ownFile: null });
    expect(meta.description).toBe(
      '목표\n\n운영체제, 3주차 2편\n\n강의 정리 노트를 바탕으로 AI 음성과 코드로 그린 도식으로 만든 영상입니다.',
    );
    expect(meta.tags).toEqual(['운영체제', '3주차']);
  });
});
