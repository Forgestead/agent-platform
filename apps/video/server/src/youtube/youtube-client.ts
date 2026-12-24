import type { Privacy } from '../api/lecture.ts';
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
  readonly title: string | null;
}

export interface VideoAnalytics {
  readonly id: string;
  readonly watchMinutes: number;
  readonly avgViewSec: number;
}

interface VideoResource {
  id: string;
  snippet?: Record<string, unknown>;
  status?: Record<string, unknown>;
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

  /**
   * 영상을 비공개로 올린다(재개 가능 올리기: 자리 받기 POST 뒤 파일 PUT). 돌려주는 값은 영상 id.
   * AI 목소리로 읽은 영상이라 `containsSyntheticMedia` 를 켠다(유튜브의 합성 콘텐츠 표시).
   */
  async uploadVideo(file: Blob, meta: UploadMeta, signal?: AbortSignal): Promise<string> {
    const resource = {
      snippet: {
        title: meta.title,
        description: meta.description,
        tags: [...meta.tags],
        categoryId: EDUCATION_CATEGORY,
        defaultLanguage: 'ko',
        defaultAudioLanguage: 'ko',
      },
      status: { privacyStatus: 'private', selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
    };
    const start = await this.call(`${YT_UPLOAD}/videos?uploadType=resumable&part=snippet,status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'video/mp4',
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify(resource),
      signal,
    });
    const location = start.headers.get('location');
    if (location === null) {
      throw new YouTubeApiError('유튜브가 올릴 자리를 주지 않았습니다.', start.status, null);
    }
    const res = await this.call(location, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4' },
      body: file,
      signal,
    });
    const video = (await res.json()) as VideoResource;
    return video.id;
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

  async addToPlaylist(playlistId: string, videoId: string): Promise<void> {
    await this.call(`${YT_API}/playlistItems?part=snippet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId } } }),
    });
  }

  /**
   * 공개 범위를 바꾼다. `status` 부분을 통째로 보내야 해서(빠진 칸은 기본값이 된다) 지금 값을 읽어 고친다.
   */
  async setPrivacy(videoId: string, privacy: Privacy): Promise<void> {
    const video = await this.video(videoId, 'status');
    const s = video.status ?? {};
    const status = {
      privacyStatus: privacy,
      embeddable: s['embeddable'],
      license: s['license'],
      publicStatsViewable: s['publicStatsViewable'],
      selfDeclaredMadeForKids: s['selfDeclaredMadeForKids'] ?? false,
      containsSyntheticMedia: s['containsSyntheticMedia'],
    };
    await this.call(`${YT_API}/videos?part=status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ id: videoId, status }),
    });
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

  /** 조회수, 좋아요, 공개 범위, 제목(한 번에 50개까지). 지워진 영상은 결과에 없다. */
  async counts(videoIds: readonly string[]): Promise<VideoCounts[]> {
    const out: VideoCounts[] = [];
    for (let i = 0; i < videoIds.length; i += 50) {
      const ids = videoIds.slice(i, i + 50).join(',');
      const body = await this.json<{ items?: VideoResource[] }>(
        `${YT_API}/videos?part=statistics,status,snippet&id=${encodeURIComponent(ids)}`,
      );
      for (const v of body.items ?? []) {
        out.push({
          id: v.id,
          views: Number(v.statistics?.viewCount ?? 0),
          likes: Number(v.statistics?.likeCount ?? 0),
          privacy: (v.status?.['privacyStatus'] as Privacy | undefined) ?? null,
          title: (v.snippet?.['title'] as string | undefined) ?? null,
        });
      }
    }
    return out;
  }

  /** 시청 시간(분)과 평균 시청 길이(초). 유튜브 분석은 하루 이틀 늦게 잡힌다. */
  async analytics(videoIds: readonly string[], startDate: string, endDate: string): Promise<VideoAnalytics[]> {
    if (videoIds.length === 0) {
      return [];
    }
    const q = new URLSearchParams({
      ids: 'channel==MINE',
      startDate,
      endDate,
      metrics: 'estimatedMinutesWatched,averageViewDuration',
      dimensions: 'video',
      filters: `video==${videoIds.join(',')}`,
    });
    const body = await this.json<{ rows?: [string, number, number][] }>(`${YT_ANALYTICS}?${q.toString()}`);
    return (body.rows ?? []).map(([id, minutes, avg]) => ({ id, watchMinutes: minutes, avgViewSec: avg }));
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
  private async call(url: string, init: RequestInit): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.tokens.get();
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      const res = await this.fetcher(url, { ...init, headers });
      if (res.status === 401 && attempt === 0) {
        this.tokens.invalidate();
        continue;
      }
      if (!res.ok) {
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
  insufficientPermissions: '권한이 모자랍니다. 유튜브를 다시 연결하세요.',
};

async function apiError(res: Response): Promise<YouTubeApiError> {
  const body = (await res.json().catch(() => ({}))) as {
    error?: { message?: string; errors?: { reason?: string }[] };
  };
  const reason = body.error?.errors?.[0]?.reason ?? null;
  const hint = reason === null ? undefined : REASON_HINTS[reason];
  const message = hint ?? `유튜브 API 오류(HTTP ${res.status}${reason === null ? '' : `, ${reason}`}): ${body.error?.message ?? ''}`.trim();
  return new YouTubeApiError(message, res.status, reason);
}
