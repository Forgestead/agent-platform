import type { BunFile } from 'bun';

import type { DirectVideoState, Privacy } from '../api/lecture.ts';
import type { RetentionPoint } from '../api/performance.ts';
import type { FetchLike } from './google-oauth.ts';

/**
 * YouTube Data API v3, YouTube Analytics API v2 의 필요한 호출만. 토큰은 `AccessTokens` 가 주고, 401 이면 한 번
 * 새로 받아 다시 부른다. 오류는 Google 의 오류 이유(`quotaExceeded` 등)를 담은 `YouTubeApiError` 다.
 */
export const YT_API = 'https://www.googleapis.com/youtube/v3';
export const YT_UPLOAD = 'https://www.googleapis.com/upload/youtube/v3';
export const YT_ANALYTICS = 'https://youtubeanalytics.googleapis.com/v2/reports';

/** 유튜브 분류 「교육」. */
export const EDUCATION_CATEGORY = '27';

/** 영상을 나눠 보내는 조각(유튜브는 256KB 의 배수를 받는다). */
export const UPLOAD_CHUNK_BYTES = 32 * 1024 * 1024;
/** 분석 보고서 하나가 돌려주는 영상의 수. */
const ANALYTICS_ROWS = 200;
/** 조각을 받았고 더 보내라는 응답. */
const RESUME = 308;

export interface AccessTokens {
  get(): Promise<string>;
  /** 401 을 받았다: 다음 `get` 은 새로 받는다. */
  invalidate(): void;
}

export class YouTubeApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason: string | null,
  ) {
    super(message);
    this.name = 'YouTubeApiError';
  }
}

export interface UploadMeta {
  readonly title: string;
  readonly description: string;
  readonly tags: readonly string[];
  /** AI 가 만든 영상(유튜브의 합성 콘텐츠 표시). */
  readonly synthetic: boolean;
  /** 파일의 MIME(`video/mp4` 등). */
  readonly mime: string;
}

export interface ChannelInfo {
  readonly id: string;
  readonly title: string;
}

export interface VideoCounts {
  readonly id: string;
  readonly views: number;
  readonly likes: number;
  readonly privacy: Privacy | null;
  /** 예약한 공개 시각. */
  readonly publishAt: Date | null;
  readonly title: string | null;
  /** 공개한 때. 공개한 적이 없으면 올린 때. */
  readonly publishedAt: Date | null;
  /** 길이(초). 라이브처럼 아직 정해지지 않았으면 null. */
  readonly seconds: number | null;
  readonly thumbnailUrl: string | null;
  /** 보통 영상과 다른 상태. */
  readonly state: DirectVideoState | null;
}

export interface MyChannelInfo {
  /** 구독자 수. 채널이 숨겼으면 null. */
  readonly subscribers: number | null;
  /** 이 채널에 올린 영상이 모두 든 재생목록. */
  readonly uploads: string | null;
}

export interface VideoAnalytics {
  readonly id: string;
  readonly watchMinutes: number;
  readonly avgViewSec: number;
  readonly avgViewPct: number;
}

interface VideoResource {
  id: string;
  snippet?: Record<string, unknown>;
  status?: Record<string, unknown>;
  contentDetails?: { duration?: string };
  statistics?: { viewCount?: string; likeCount?: string };
}

export class YouTubeClient {
  constructor(
    private readonly tokens: AccessTokens,
    private readonly fetcher: FetchLike,
  ) {}

  async myChannel(): Promise<ChannelInfo> {
    const body = await this.json<{ items?: { id: string; snippet: { title: string } }[] }>(`${YT_API}/channels?part=snippet&mine=true`);
    const item = body.items?.[0];
    if (item === undefined) {
      throw new YouTubeApiError('이 Google 계정에 유튜브 채널이 없습니다. 유튜브에서 채널을 먼저 만드세요.', 404, null);
    }
    return { id: item.id, title: item.snippet.title };
  }

  /** 연결한 채널의 구독자 수와 업로드 재생목록. */
  async channelInfo(): Promise<MyChannelInfo> {
    const body = await this.json<{
      items?: {
        statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean };
        contentDetails?: { relatedPlaylists?: { uploads?: string } };
      }[];
    }>(`${YT_API}/channels?part=contentDetails,statistics&mine=true`);
    const item = body.items?.[0];
    const count = item?.statistics?.hiddenSubscriberCount === true ? undefined : item?.statistics?.subscriberCount;
    return { subscribers: count === undefined ? null : Number(count), uploads: item?.contentDetails?.relatedPlaylists?.uploads ?? null };
  }

  /** 재생목록에 든 영상의 id 모두(50개씩 이어 읽는다). 영상을 하나도 올리지 않은 채널은 업로드 재생목록이 404 다. */
  async playlistVideoIds(playlistId: string): Promise<string[]> {
    const ids = new Set<string>();
    let page = '';
    do {
      const q = new URLSearchParams({ part: 'contentDetails', maxResults: '50', playlistId, ...(page === '' ? {} : { pageToken: page }) });
      let body: { items?: { contentDetails?: { videoId?: string } }[]; nextPageToken?: string };
      try {
        body = await this.json(`${YT_API}/playlistItems?${q.toString()}`);
      } catch (err) {
        if (page === '' && err instanceof YouTubeApiError && err.reason === 'playlistNotFound') {
          return [];
        }
        throw err;
      }
      for (const item of body.items ?? []) {
        if (item.contentDetails?.videoId !== undefined) {
          ids.add(item.contentDetails.videoId);
        }
      }
      page = body.nextPageToken ?? '';
    } while (page !== '');
    return [...ids];
  }

  /**
   * 영상을 비공개로 올린다(재개 가능 올리기: 자리 받기 POST 뒤 파일 PUT). 돌려주는 값은 영상 id.
   * AI 목소리로 읽은 영상이면 `containsSyntheticMedia` 를 켠다. 큰 파일은 조각으로 나눠 보낸다(통째로 메모리에 읽지 않게).
   */
  async uploadVideo(file: BunFile, meta: UploadMeta, signal?: AbortSignal): Promise<string> {
    const resource = {
      snippet: {
        title: meta.title,
        description: meta.description,
        tags: [...meta.tags],
        categoryId: EDUCATION_CATEGORY,
        defaultLanguage: 'ko',
        defaultAudioLanguage: 'ko',
      },
      status: { privacyStatus: 'private', selfDeclaredMadeForKids: false, containsSyntheticMedia: meta.synthetic },
    };
    const start = await this.call(`${YT_UPLOAD}/videos?uploadType=resumable&part=snippet,status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': meta.mime,
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify(resource),
      signal,
    });
    const location = start.headers.get('location');
    if (location === null) {
      throw new YouTubeApiError('유튜브가 올릴 자리를 주지 않았습니다.', start.status, null);
    }
    for (let start = 0; ;) {
      const end = Math.min(start + UPLOAD_CHUNK_BYTES, file.size);
      const whole = start === 0 && end === file.size;
      const res = await this.call(
        location,
        {
          method: 'PUT',
          headers: {
            'Content-Type': meta.mime,
            ...(whole ? {} : { 'Content-Range': `bytes ${start}-${end - 1}/${file.size}` }),
          },
          body: whole ? file : file.slice(start, end),
          redirect: 'manual',
          signal,
        },
        RESUME,
      );
      if (res.status !== RESUME) {
        return ((await res.json()) as VideoResource).id;
      }
      // 받은 곳까지가 `Range: bytes=0-<끝>` 으로 온다. 없으면 하나도 받지 못했다
      const last = /-(\d+)$/.exec(res.headers.get('range') ?? '')?.[1];
      const next = last === undefined ? 0 : Number(last) + 1;
      if (next <= start || next >= file.size) {
        throw new YouTubeApiError('유튜브가 영상을 이어 받지 못했습니다. 다시 업로드하세요.', res.status, null);
      }
      start = next;
    }
  }

  /** 썸네일(JPEG, PNG, 2MB 까지). 채널 인증(전화) 전에는 403 이다. */
  async setThumbnail(videoId: string, image: Blob, type: string): Promise<void> {
    await this.call(`${YT_UPLOAD}/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
      method: 'POST',
      headers: { 'Content-Type': type },
      body: image,
    });
  }

  /** 자막(SRT) 올리기. multipart/related 한 몸통에 정보 JSON 과 파일을 싣는다. */
  async insertCaption(videoId: string, srt: string, name = '한국어'): Promise<void> {
    const boundary = `va${crypto.randomUUID().replaceAll('-', '')}`;
    const meta = JSON.stringify({ snippet: { videoId, language: 'ko', name } });
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
      `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n${srt}\r\n--${boundary}--\r\n`;
    await this.call(`${YT_UPLOAD}/captions?uploadType=multipart&part=snippet`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  async createPlaylist(title: string, description: string): Promise<string> {
    const body = await this.json<{ id: string }>(`${YT_API}/playlists?part=snippet,status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ snippet: { title, description, defaultLanguage: 'ko' }, status: { privacyStatus: 'public' } }),
    });
    return body.id;
  }

  /** 재생목록의 이름을 바꾼다. `snippet` 을 통째로 보내야 해서(빠진 칸은 지워진다) 지금 설명을 읽어 함께 보낸다. */
  async renamePlaylist(playlistId: string, title: string, description: (old: string) => string): Promise<void> {
    const q = new URLSearchParams({ part: 'snippet', id: playlistId });
    const found = await this.json<{ items?: { snippet?: { description?: string; defaultLanguage?: string } }[] }>(
      `${YT_API}/playlists?${q.toString()}`,
    );
    const snippet = found.items?.[0]?.snippet;
    if (snippet === undefined) {
      throw new YouTubeApiError('유튜브에 재생목록이 없습니다.', 404, 'playlistNotFound');
    }
    await this.call(`${YT_API}/playlists?part=snippet`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        id: playlistId,
        snippet: {
          title,
          description: description(snippet.description ?? ''),
          ...(snippet.defaultLanguage === undefined ? {} : { defaultLanguage: snippet.defaultLanguage }),
        },
      }),
    });
  }

  /** `position` 은 넣을 자리(0부터). 주지 않으면 맨 뒤다. */
  async addToPlaylist(playlistId: string, videoId: string, position?: number): Promise<void> {
    await this.call(`${YT_API}/playlistItems?part=snippet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId }, ...(position === undefined ? {} : { position }) },
      }),
    });
  }

  /**
   * 공개 범위를 바꾸거나 공개를 예약한다(예약은 `private` 으로 보내야 한다). `status` 부분을 통째로 보내야 해서(빠진 칸은
   * 지워진다) 지금 값을 읽어 고친다. `publishAt` 을 빼고 보내면 앞의 예약이 지워진다.
   */
  async setPrivacy(videoId: string, privacy: Privacy, publishAt: Date | null = null): Promise<void> {
    const video = await this.video(videoId, 'status');
    const s = video.status ?? {};
    const status = {
      privacyStatus: privacy,
      ...(publishAt === null ? {} : { publishAt: publishAt.toISOString() }),
      embeddable: s['embeddable'],
      license: s['license'],
      publicStatsViewable: s['publicStatsViewable'],
      selfDeclaredMadeForKids: s['selfDeclaredMadeForKids'],
      containsSyntheticMedia: s['containsSyntheticMedia'],
    };
    await this.call(`${YT_API}/videos?part=status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ id: videoId, status }),
    });
  }

  /** 영상을 유튜브에서 삭제한다(되돌릴 수 없다). 공개한 영상도 된다. */
  async deleteVideo(videoId: string): Promise<void> {
    await this.call(`${YT_API}/videos?id=${encodeURIComponent(videoId)}`, { method: 'DELETE' });
  }

  /** 지금 제목과 설명(고치기 칸을 채운다). */
  async snippetOf(videoId: string): Promise<{ title: string; description: string }> {
    const s = (await this.video(videoId, 'snippet')).snippet ?? {};
    return { title: String(s['title'] ?? ''), description: String(s['description'] ?? '') };
  }

  /** 제목, 설명을 고친다. `snippet` 도 통째로 보내야 해서 지금 값(분류, 태그, 언어)을 읽어 둔다. */
  async updateSnippet(videoId: string, title: string, description: string): Promise<void> {
    const video = await this.video(videoId, 'snippet');
    const s = video.snippet ?? {};
    const snippet = {
      title,
      description,
      categoryId: s['categoryId'] ?? EDUCATION_CATEGORY,
      tags: s['tags'],
      defaultLanguage: s['defaultLanguage'],
      defaultAudioLanguage: s['defaultAudioLanguage'],
    };
    await this.call(`${YT_API}/videos?part=snippet`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ id: videoId, snippet }),
    });
  }

  /** 조회수, 좋아요, 공개 범위, 제목, 길이, 썸네일(한 번에 50개까지). 지워진 영상은 결과에 없다. */
  async counts(videoIds: readonly string[]): Promise<VideoCounts[]> {
    const out: VideoCounts[] = [];
    for (let i = 0; i < videoIds.length; i += 50) {
      const ids = videoIds.slice(i, i + 50).join(',');
      const body = await this.json<{ items?: VideoResource[] }>(
        `${YT_API}/videos?part=statistics,status,snippet,contentDetails&id=${encodeURIComponent(ids)}`,
      );
      for (const v of body.items ?? []) {
        out.push({
          id: v.id,
          views: Number(v.statistics?.viewCount ?? 0),
          likes: Number(v.statistics?.likeCount ?? 0),
          privacy: (v.status?.['privacyStatus'] as Privacy | undefined) ?? null,
          publishAt: dateOf(v.status?.['publishAt']),
          title: (v.snippet?.['title'] as string | undefined) ?? null,
          publishedAt: dateOf(v.snippet?.['publishedAt']),
          seconds: durationSec(v.contentDetails?.duration),
          thumbnailUrl: thumbnailOf(v.snippet?.['thumbnails']),
          state: stateOf(v),
        });
      }
    }
    return out;
  }

  /** 시청 시간(분), 평균 시청 길이(초), 평균 시청 비율(%). 유튜브 분석은 하루 이틀 늦게 잡힌다. */
  async analytics(videoIds: readonly string[], startDate: string, endDate: string): Promise<VideoAnalytics[]> {
    const out: VideoAnalytics[] = [];
    for (let i = 0; i < videoIds.length; i += ANALYTICS_ROWS) {
      const rows = await this.report<[string, number, number, number]>({
        startDate,
        endDate,
        metrics: 'estimatedMinutesWatched,averageViewDuration,averageViewPercentage',
        dimensions: 'video',
        filters: `video==${videoIds.slice(i, i + ANALYTICS_ROWS).join(',')}`,
        sort: '-estimatedMinutesWatched',
        maxResults: String(ANALYTICS_ROWS),
      });
      out.push(...rows.map(([id, watchMinutes, avgViewSec, avgViewPct]) => ({ id, watchMinutes, avgViewSec, avgViewPct })));
    }
    return out;
  }

  /** 시청 지속: 영상의 자리(0~1)마다 보고 있던 비율. 영상 하나씩만 물을 수 있고, 조회가 적으면 빈 목록이다. */
  async retention(videoId: string, startDate: string, endDate: string): Promise<RetentionPoint[]> {
    const rows = await this.report<[number, number]>({
      startDate,
      endDate,
      metrics: 'audienceWatchRatio',
      dimensions: 'elapsedVideoTimeRatio',
      filters: `video==${videoId}`,
    });
    return rows.map(([at, watch]) => ({ at, watch })).sort((a, b) => a.at - b.at);
  }

  private async report<Row>(query: Readonly<Record<string, string>>): Promise<Row[]> {
    const q = new URLSearchParams({ ids: 'channel==MINE', ...query });
    return (await this.json<{ rows?: Row[] }>(`${YT_ANALYTICS}?${q.toString()}`)).rows ?? [];
  }

  private async video(videoId: string, part: string): Promise<VideoResource> {
    const body = await this.json<{ items?: VideoResource[] }>(`${YT_API}/videos?part=${part}&id=${encodeURIComponent(videoId)}`);
    const item = body.items?.[0];
    if (item === undefined) {
      throw new YouTubeApiError('유튜브에서 영상을 찾을 수 없습니다(지워졌을 수 있습니다).', 404, 'videoNotFound');
    }
    return item;
  }

  private async json<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await this.call(url, init);
    return (await res.json()) as T;
  }

  /** 토큰을 붙여 부른다. 401 이면 토큰을 새로 받아 한 번 더. 실패면 `YouTubeApiError`. */
  private async call(url: string, init: RequestInit, alsoOk?: number): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.tokens.get();
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      const res = await this.fetcher(url, { ...init, headers });
      if (res.status === 401 && attempt === 0) {
        this.tokens.invalidate();
        continue;
      }
      if (!res.ok && res.status !== alsoOk) {
        throw await apiError(res);
      }
      return res;
    }
  }
}

const REASON_HINTS: Readonly<Record<string, string>> = {
  quotaExceeded: '오늘 쓸 수 있는 유튜브 API 몫을 다 썼습니다. 내일(태평양 시간 자정 뒤) 다시 하세요.',
  uploadLimitExceeded: '유튜브 채널의 하루 올리기 한도를 넘었습니다. 내일 다시 하세요.',
  forbidden: '이 작업을 할 권한이 없습니다. 유튜브를 다시 연결해 보세요.',
  invalidPublishAt: '유튜브가 이 시각의 공개 예약을 받지 않았습니다. 한 번이라도 공개한 영상은 예약할 수 없습니다.',
  insufficientPermissions: '권한이 모자랍니다. 유튜브를 다시 연결하세요.',
};

function dateOf(value: unknown): Date | null {
  const at = typeof value === 'string' ? new Date(value) : null;
  return at === null || Number.isNaN(at.getTime()) ? null : at;
}

/** ISO 8601 길이(`PT1H2M3S`, `P1DT2H`) -> 초. 0 이거나 없으면(라이브, 공개 전 프리미어) null. */
export function durationSec(value: string | undefined): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value ?? '');
  if (m === null) {
    return null;
  }
  const [d = 0, h = 0, min = 0, s = 0] = m.slice(1).map((n) => Number(n ?? 0));
  return d * 86_400 + h * 3600 + min * 60 + s || null;
}

function thumbnailOf(value: unknown): string | null {
  const t = (value ?? {}) as Readonly<Record<string, { url?: string } | undefined>>;
  const url = (t['medium'] ?? t['high'] ?? t['default'])?.url;
  return url?.startsWith('https://') === true ? url : null;
}

function stateOf(v: VideoResource): DirectVideoState | null {
  const live = v.snippet?.['liveBroadcastContent'];
  if (live === 'live' || live === 'upcoming') {
    return live;
  }
  const upload = v.status?.['uploadStatus'];
  return upload === 'uploaded' ? 'processing' : upload === 'failed' || upload === 'rejected' ? upload : null;
}

async function apiError(res: Response): Promise<YouTubeApiError> {
  const body = (await res.json().catch(() => ({}))) as {
    error?: { message?: string; errors?: { reason?: string }[] };
  };
  const reason = body.error?.errors?.[0]?.reason ?? null;
  const hint = reason === null ? undefined : REASON_HINTS[reason];
  const message = hint ?? `유튜브 API 오류(HTTP ${res.status}${reason === null ? '' : `, ${reason}`}): ${body.error?.message ?? ''}`.trim();
  return new YouTubeApiError(message, res.status, reason);
}
