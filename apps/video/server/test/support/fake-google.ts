import type { FetchLike } from '../../src/youtube/google-oauth.ts';

/** 가짜 Google 이 받은 호출 하나. 본문은 글이면 글, 파일이면 크기만. */
export interface GoogleCall {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly body: string | null;
  readonly bytes: number;
}

/** 시청 지속: 도입에서 빠지고, 42% 지점에서 크게 준다. */
const RETENTION = Array.from({ length: 100 }, (_, i) => {
  const at = (i + 1) / 100;
  return [at, Number(((at < 0.05 ? 1 - at * 6 : 0.7 - at * 0.15) - (at > 0.42 ? 0.18 : 0)).toFixed(4))];
});

/** 이 플랫폼을 거치지 않고 유튜브에 올린 영상(`videos.list` 의 모양). */
export interface FakeUpload {
  readonly id: string;
  readonly snippet: Readonly<Record<string, unknown>>;
  readonly status: { readonly privacyStatus: string; readonly publishAt?: string; readonly [key: string]: unknown };
  readonly statistics?: Readonly<Record<string, string>>;
  readonly contentDetails?: { readonly duration?: string };
}

export type GoogleRoute = (call: GoogleCall) => Response | undefined;

/**
 * 시험용 Google API(OAuth 토큰, YouTube Data, Analytics). 기본 응답이 있고 `routes` 가 먼저 답한다(실패 흉내).
 * 실제 Google 을 부르지 않는다.
 */
export function fakeGoogle(routes: GoogleRoute[] = [], uploads: readonly FakeUpload[] = []) {
  const calls: GoogleCall[] = [];
  let videos = 0;
  let playlists = 0;
  /** 바꾼 공개 범위(영상 id -> 값). 처음은 비공개다. */
  const privacy = new Map<string, string>();
  /** 예약한 공개 시각(영상 id -> ISO 시각). */
  const publishAt = new Map<string, string>();
  const deleted = new Set<string>();
  for (const u of uploads) {
    privacy.set(u.id, u.status.privacyStatus);
    if (u.status.publishAt !== undefined) {
      publishAt.set(u.id, u.status.publishAt);
    }
  }
  const uploadOf = (id: string) => uploads.find((u) => u.id === id);
  const fetcher: FetchLike = async (url, init = {}) => {
    let body: string | null = null;
    let bytes = 0;
    if (typeof init.body === 'string') {
      body = init.body;
      bytes = body.length;
    } else if (init.body instanceof Blob) {
      bytes = init.body.size;
    }
    const call: GoogleCall = { method: init.method ?? 'GET', url, headers: new Headers(init.headers), body, bytes };
    calls.push(call);
    for (const route of routes) {
      const res = route(call);
      if (res !== undefined) {
        return res;
      }
    }
    return defaults(call);
  };

  function defaults(call: GoogleCall): Response {
    const { method, url } = call;
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      const form = new URLSearchParams(call.body ?? '');
      return Response.json({
        access_token: `access-${calls.length}`,
        expires_in: 3600,
        ...(form.get('grant_type') === 'authorization_code' ? { refresh_token: 'refresh-1' } : {}),
      });
    }
    if (url.startsWith('https://oauth2.googleapis.com/revoke')) {
      return new Response('{}');
    }
    if (url.includes('/youtube/v3/channels?part=contentDetails')) {
      const item = { statistics: { subscriberCount: '1280' }, contentDetails: { relatedPlaylists: { uploads: 'UU123' } } };
      return Response.json({ items: [item] });
    }
    if (url.includes('/youtube/v3/playlistItems?') && method === 'GET') {
      // 이 플랫폼에서 올린 것(vid1…)도 업로드 재생목록에 함께 든다. 두 쪽으로 나눠 준다
      const ids = [...uploads.map((u) => u.id), ...Array.from({ length: videos }, (_, i) => `vid${i + 1}`)];
      const second = new URL(url).searchParams.get('pageToken') === 'p2';
      const half = Math.ceil(ids.length / 2);
      return Response.json({
        items: (second ? ids.slice(half) : ids.slice(0, half)).map((videoId) => ({ contentDetails: { videoId } })),
        ...(second ? {} : { nextPageToken: 'p2' }),
      });
    }
    if (url.includes('/youtube/v3/channels')) {
      return Response.json({ items: [{ id: 'UC123', snippet: { title: '강의 채널' } }] });
    }
    if (url.includes('/upload/youtube/v3/videos') && method === 'POST') {
      return new Response('', { status: 200, headers: { Location: 'https://upload.example/session-1' } });
    }
    if (url === 'https://upload.example/session-1' && method === 'PUT') {
      videos += 1;
      return Response.json({ id: `vid${videos}` });
    }
    if (url.includes('/captions') || url.includes('/thumbnails/set') || url.includes('/playlistItems')) {
      return Response.json({ id: 'ok' });
    }
    if (url.includes('/youtube/v3/playlists') && method === 'POST') {
      playlists += 1;
      return Response.json({ id: `PL${playlists}` });
    }
    if (url.includes('/youtube/v3/videos?id=') && method === 'DELETE') {
      const id = new URL(url).searchParams.get('id') ?? '';
      if (deleted.has(id)) {
        return googleError(404, 'videoNotFound');
      }
      deleted.add(id);
      return new Response(null, { status: 204 });
    }
    if (url.includes('/youtube/v3/videos?part=status&id=')) {
      return Response.json({
        items: [{ id: 'vid1', status: { privacyStatus: 'private', selfDeclaredMadeForKids: false, license: 'youtube' } }],
      });
    }
    if (url.includes('/youtube/v3/videos?part=snippet&id=')) {
      return Response.json({ items: [{ id: 'vid1', snippet: { title: '옛 제목', categoryId: '27', tags: ['운영체제'] } }] });
    }
    if (url.includes('/youtube/v3/videos?part=statistics')) {
      return Response.json({
        items: (new URL(url).searchParams.get('id') ?? '')
          .split(',')
          .filter((id) => !deleted.has(id))
          .map((id) => ({
            id,
            snippet: uploadOf(id)?.snippet ?? { title: `유튜브 ${id}` },
            statistics: uploadOf(id)?.statistics ?? { viewCount: '12', likeCount: '3' },
            contentDetails: uploadOf(id)?.contentDetails,
            status: { ...uploadOf(id)?.status, privacyStatus: privacy.get(id) ?? 'private', publishAt: publishAt.get(id) },
          })),
      });
    }
    if (url.includes('/youtube/v3/videos') && method === 'PUT') {
      const sent = JSON.parse(call.body ?? '{}') as { id?: string; status?: { privacyStatus?: string; publishAt?: string } };
      if (sent.id !== undefined && sent.status?.privacyStatus !== undefined) {
        privacy.set(sent.id, sent.status.privacyStatus);
        // 빼고 보낸 칸은 지워진다
        publishAt.delete(sent.id);
        if (sent.status.publishAt !== undefined) {
          publishAt.set(sent.id, sent.status.publishAt);
        }
      }
      return Response.json({ id: sent.id ?? 'vid1' });
    }
    if (url.startsWith('https://youtubeanalytics.googleapis.com/')) {
      if (new URL(url).searchParams.get('dimensions') === 'elapsedVideoTimeRatio') {
        return Response.json({ rows: RETENTION });
      }
      const ids = (new URL(url).searchParams.get('filters') ?? '').replace('video==', '').split(',');
      return Response.json({ rows: ids.map((id) => [id, 40, 95, 47.5]) });
    }
    return Response.json({ error: { message: `가짜에 없는 호출: ${method} ${url}` } }, { status: 500 });
  }

  return {
    fetch: fetcher,
    calls,
    /** 사람이 유튜브에서 직접 삭제한 흉내. */
    drop: (id: string) => void deleted.add(id),
    find: (pred: (c: GoogleCall) => boolean) => calls.filter(pred),
  };
}

/** Google 오류 응답. */
export function googleError(status: number, reason: string): Response {
  return Response.json({ error: { code: status, message: reason, errors: [{ reason }] } }, { status });
}
