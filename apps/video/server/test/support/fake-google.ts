import type { FetchLike } from '../../src/youtube/google-oauth.ts';

/** 가짜 Google 이 받은 호출 하나. 본문은 글이면 글, 파일이면 크기만. */
export interface GoogleCall {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly body: string | null;
  readonly bytes: number;
}

export type GoogleRoute = (call: GoogleCall) => Response | undefined;

/**
 * 시험용 Google API(OAuth 토큰, YouTube Data, Analytics). 기본 응답이 있고 `routes` 가 먼저 답한다(실패 흉내).
 * 실제 Google 을 부르지 않는다.
 */
export function fakeGoogle(routes: GoogleRoute[] = []) {
  const calls: GoogleCall[] = [];
  let videos = 0;
  let playlists = 0;
  /** 바꾼 공개 범위(영상 id -> 값). 처음은 비공개다. */
  const privacy = new Map<string, string>();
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
        items: (new URL(url).searchParams.get('id') ?? '').split(',').map((id) => ({
          id,
          snippet: { title: `유튜브 ${id}` },
          statistics: { viewCount: '12', likeCount: '3' },
          status: { privacyStatus: privacy.get(id) ?? 'private' },
        })),
      });
    }
    if (url.includes('/youtube/v3/videos') && method === 'PUT') {
      const sent = JSON.parse(call.body ?? '{}') as { id?: string; status?: { privacyStatus?: string } };
      if (sent.id !== undefined && sent.status?.privacyStatus !== undefined) {
        privacy.set(sent.id, sent.status.privacyStatus);
      }
      return Response.json({ id: sent.id ?? 'vid1' });
    }
    if (url.startsWith('https://youtubeanalytics.googleapis.com/')) {
      const ids = (new URL(url).searchParams.get('filters') ?? '').replace('video==', '').split(',');
      return Response.json({ rows: ids.map((id) => [id, 40, 95]) });
    }
    return Response.json({ error: { message: `가짜에 없는 호출: ${method} ${url}` } }, { status: 500 });
  }

  return {
    fetch: fetcher,
    calls,
    find: (pred: (c: GoogleCall) => boolean) => calls.filter(pred),
  };
}

/** Google 오류 응답. */
export function googleError(status: number, reason: string): Response {
  return Response.json({ error: { code: status, message: reason, errors: [{ reason }] } }, { status });
}
