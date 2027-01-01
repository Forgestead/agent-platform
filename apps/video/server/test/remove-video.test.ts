import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import type { RemovedVideo } from '../src/api/lecture.ts';
import { episodeDir } from '../src/lecture/episode-view.ts';
import { fakeGoogle, type GoogleCall, googleError, type GoogleRoute } from './support/fake-google.ts';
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
const isDelete = (x: GoogleCall) => x.method === 'DELETE';
const isPrivacy = (x: GoogleCall) => x.method === 'PUT' && x.url.endsWith('part=status');

/** 편 두 개를 올린 프로젝트(`vid1`, `vid2`). */
async function uploaded(routes: GoogleRoute[] = []) {
  const google = fakeGoogle(routes, [{ id: 'trip-0001', snippet: { title: '제주 여행' }, status: { privacyStatus: 'public' } }]);
  h = harness({ env, fetch: google.fetch, start: true });
  await h.youtube.finishConnect('code-1', new URL(h.youtube.startConnect()).searchParams.get('state')!);
  const p = h.projects.create('3주차 RAID', { category: 'LECTURE' });
  h.projects.setLectureSettings(p.id, { approvePublish: false });
  const topic = { goal: '줄무늬', covers: ['4'], targetSec: 180 };
  const rows = splitInto(h, p.id, [
    { title: 'RAID-0', ...topic },
    { title: 'RAID-1', ...topic },
  ]);
  for (const row of rows) {
    const dir = join(h.projects.dirOf(p.id), episodeDir(row.number));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'episode.mp4'), new Uint8Array(100));
    h.episodes.rendered(row.id, 200);
    await h.queue.idle();
  }
  const c = client(h);
  const remove = (id: number) => c.json('DELETE', `/api/episodes/${id}/youtube`);
  const channel = async () => ((await (await c.get('/api/channel')).json()) as { episodeId: number }[]).map((v) => v.episodeId);
  return { google, c, remove, channel, projectId: p.id, id: rows[0]!.id, other: rows[1]!.id };
}

const outcome = async (res: Response) => (await res.json()) as RemovedVideo;

describe('유튜브에서 영상 내리기', () => {
  test('공개한 영상도 유튜브에서 삭제하고 채널에서 빼며, 만든 영상은 남아 다시 올릴 수 있다', async () => {
    const { google, c, remove, channel, id, other } = await uploaded();
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    const res = await remove(id);
    expect(res.status).toBe(200);
    expect(await outcome(res)).toEqual({ outcome: 'DELETED', reason: null });
    expect(google.find(isDelete).map((x) => new URL(x.url).searchParams.get('id'))).toEqual(['vid1']);
    expect(await channel()).toEqual([other]);
    expect(h.episodes.get(id)).toMatchObject({ status: 'RENDERED', youtubeId: null, publishedAt: null, videoSec: 200 });
    // 자동 업로드가 켜져 있어도 저절로 다시 올라가지 않는다
    await h.queue.idle();
    expect(h.episodes.get(id).youtubeId).toBeNull();
    h.episodes.upload(id);
    await h.queue.idle();
    expect(h.episodes.get(id)).toMatchObject({ status: 'UPLOADED', youtubeId: 'vid3' });
  });

  test('유튜브에서 이미 삭제한 영상은 기록만 삭제한다', async () => {
    const { google, remove, channel, id, other } = await uploaded();
    google.drop('vid1');
    expect(await outcome(await remove(id))).toEqual({ outcome: 'GONE', reason: null });
    expect(await channel()).toEqual([other]);
    // 확인한 뒤 삭제하기 전에 없어져도 같다
    await h.close();
    const late = await uploaded([(x) => (isDelete(x) ? googleError(404, 'videoNotFound') : undefined)]);
    expect((await outcome(await late.remove(late.id))).outcome).toBe('GONE');
  });

  test('삭제를 거절하면 비공개로 바꾼 뒤 다시 삭제한다', async () => {
    let tries = 0;
    const { google, c, remove, channel, id, other } = await uploaded([
      (x) => (isDelete(x) && ++tries === 1 ? googleError(403, 'forbidden') : undefined),
    ]);
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    expect((await outcome(await remove(id))).outcome).toBe('DELETED');
    expect(JSON.parse(google.find(isPrivacy).at(-1)!.body!).status.privacyStatus).toBe('private');
    expect(await channel()).toEqual([other]);
  });

  test('끝내 삭제하지 못하면 비공개로 두고, 기록이 남아 다시 삭제할 수 있다', async () => {
    let deny = true;
    const { c, remove, channel, id, other } = await uploaded([(x) => (deny && isDelete(x) ? googleError(403, 'forbidden') : undefined)]);
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    const res = await outcome(await remove(id));
    expect(res.outcome).toBe('HIDDEN');
    expect(res.reason).toContain('권한');
    expect(h.episodes.get(id)).toMatchObject({ youtubeId: 'vid1', youtubePrivacy: 'private' });
    // 이미 비공개면 거절한 이유를 그대로 전한다
    expect((await remove(id)).status).toBe(409);
    deny = false;
    expect((await outcome(await remove(id))).outcome).toBe('DELETED');
    expect(await channel()).toEqual([other]);
  });

  test('예약한 영상을 삭제하지 못하면 예약을 풀어 공개되지 않게 한다', async () => {
    const { c, remove, id } = await uploaded([(x) => (isDelete(x) ? googleError(403, 'forbidden') : undefined)]);
    await c.json('PUT', `/api/episodes/${id}/schedule`, { publishAt: Date.now() + 60 * 60_000 });
    expect((await outcome(await remove(id))).outcome).toBe('HIDDEN');
    expect(h.episodes.get(id)).toMatchObject({ youtubePrivacy: 'private', publishAt: null });
  });

  test('한도를 다 썼으면 비공개로도 바꾸지 않고 이유를 준다', async () => {
    const { google, c, remove, id } = await uploaded([(x) => (isDelete(x) ? googleError(403, 'quotaExceeded') : undefined)]);
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    const before = google.find(isPrivacy).length;
    expect((await remove(id)).status).toBe(409);
    expect(google.find(isPrivacy)).toHaveLength(before);
    expect(h.episodes.get(id)).toMatchObject({ youtubeId: 'vid1', youtubePrivacy: 'public' });
  });

  test('작업 중, 연결 없음, 화면 밖의 요청은 거절하고 유튜브에 보내지 않는다', async () => {
    const { google, c, remove, projectId, id } = await uploaded();
    const outside = (path: string) => c.handler(new Request(`${BASE}${path}`, { method: 'DELETE' }));
    expect((await outside(`/api/episodes/${id}/youtube`)).status).toBeGreaterThanOrEqual(400);
    expect((await outside(`/api/projects/${projectId}?youtube=1`)).status).toBeGreaterThanOrEqual(400);
    h.episodes.upload(id);
    expect((await remove(id)).status).toBe(409);
    await h.queue.idle();
    await h.youtube.disconnect();
    expect((await remove(id)).status).toBe(409);
    expect(google.find(isDelete)).toHaveLength(0);
  });

  test('직접 올린 영상도 삭제한다', async () => {
    const { google, c } = await uploaded();
    expect((await outcome(await c.json('DELETE', '/api/channel/videos/trip-0001/youtube'))).outcome).toBe('DELETED');
    expect((await c.json('DELETE', '/api/channel/videos/vid1/youtube')).status).toBe(409);
    expect(google.find(isDelete)).toHaveLength(1);
  });
});

describe('프로젝트 삭제', () => {
  test('고르면 업로드한 영상을 모두 유튜브에서 삭제한다', async () => {
    const { google, c, projectId, channel } = await uploaded();
    google.drop('vid1');
    const dir = h.projects.dirOf(projectId);
    expect(await (await c.json('DELETE', `/api/projects/${projectId}?youtube=1`)).json()).toEqual({ ok: true, hidden: 0 });
    expect(google.find(isDelete).map((x) => new URL(x.url).searchParams.get('id'))).toEqual(['vid2']);
    expect(await channel()).toEqual([]);
    expect(existsSync(dir)).toBe(false);
  });

  test('고르지 않으면 유튜브의 영상은 그대로 둔다', async () => {
    const { google, c, projectId } = await uploaded();
    expect((await c.json('DELETE', `/api/projects/${projectId}`)).status).toBe(200);
    expect(google.find(isDelete)).toHaveLength(0);
  });

  test('영상을 내리지 못하면 프로젝트를 남긴다', async () => {
    const { c, projectId, channel } = await uploaded([
      (x) => (isDelete(x) && x.url.includes('vid2') ? googleError(403, 'quotaExceeded') : undefined),
    ]);
    expect((await c.json('DELETE', `/api/projects/${projectId}?youtube=1`)).status).toBe(409);
    expect(h.projects.get(projectId).name).toBe('3주차 RAID');
    expect(await channel()).toHaveLength(1);
  });

  test('비공개로만 바꾼 영상의 수를 알린다', async () => {
    const { c, projectId, id } = await uploaded([
      (x) => (isDelete(x) && x.url.includes('vid1') ? googleError(403, 'forbidden') : undefined),
    ]);
    await c.json('PUT', `/api/episodes/${id}/privacy`, { privacy: 'public' });
    expect(await (await c.json('DELETE', `/api/projects/${projectId}?youtube=1`)).json()).toEqual({ ok: true, hidden: 1 });
  });
});
