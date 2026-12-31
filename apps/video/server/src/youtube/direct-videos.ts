import { ParamError } from '@forgestead/agent-core/http/params.ts';
import { NotFoundError } from '@forgestead/agent-core/http/respond.ts';

import type { ChannelUploads, DirectVideo, Privacy } from '../api/lecture.ts';
import type { PerformanceView } from '../api/performance.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { TransitionError } from '../stage/machine.ts';
import { checkPublishAt, checkThumbnail } from './episode-actions.ts';
import { readRetention } from './performance-service.ts';
import { retentionDrops } from './retention.ts';
import { type VideoAnalytics, type VideoCounts, YouTubeApiError } from './youtube-client.ts';
import type { YouTubeService } from './youtube-service.ts';

/**
 * 이 플랫폼을 거치지 않고 유튜브에 올린 영상. 기록(DB)을 만들지 않고 볼 때마다 유튜브에서 읽고, 고치는 것도 유튜브에만 한다.
 * 이 플랫폼에서 올린 영상은 편 기록과 어긋나지 않게 여기서 다루지 않는다(`episode-actions.ts`).
 */
export interface DirectDeps {
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
}

/** 연결한 계정의 영상 가운데 이 플랫폼에서 올리지 않은 것 모두(비공개, 일부 공개도). */
export async function directUploads(deps: DirectDeps): Promise<ChannelUploads> {
  const api = deps.youtube.api();
  const { subscribers, uploads } = await api.channelInfo();
  if (uploads === null) {
    return { subscribers, videos: [] };
  }
  const own = ownIds(deps);
  const ids = (await api.playlistVideoIds(uploads)).filter((id) => !own.has(id));
  const counts = await api.counts(ids);
  const analytics = await deps.youtube.analytics(
    counts.map((c) => c.id),
    counts.map((c) => c.publishedAt),
  );
  const videos = counts.map((c) => directVideo(c, analytics.get(c.id)));
  return { subscribers, videos: videos.sort((a, b) => b.youtube.uploadedAt - a.youtube.uploadedAt) };
}

function directVideo(c: VideoCounts, a: VideoAnalytics | undefined): DirectVideo {
  const privacy = c.privacy ?? 'private';
  return {
    title: c.title ?? c.id,
    videoSec: c.seconds,
    thumbnailUrl: c.thumbnailUrl,
    state: c.state,
    youtube: {
      videoId: c.id,
      url: `https://youtu.be/${c.id}`,
      privacy,
      uploadedAt: c.publishedAt?.getTime() ?? 0,
      publishAt: c.publishAt?.getTime() ?? null,
      // 한 번 공개했던 영상인지는 API 로 알 수 없다. 그런 영상은 유튜브가 예약을 거절한다. 라이브는 예약을 따로 한다
      schedulable: privacy === 'private' && c.state !== 'live' && c.state !== 'upcoming',
      thumbnailError: null,
      shortUrl: null,
      shortError: null,
    },
    stats: {
      views: c.views,
      likes: c.likes,
      watchMinutes: a?.watchMinutes ?? null,
      avgViewSec: a?.avgViewSec ?? null,
      avgViewPct: a?.avgViewPct ?? null,
    },
  };
}

function ownIds(deps: DirectDeps): ReadonlySet<string | null> {
  return new Set(deps.episodes.uploadedList().flatMap((r) => [r.youtubeId, r.shortYoutubeId]));
}

/** 주소의 영상 id. 이 플랫폼에서 올린 영상이면 거절한다(편으로 고쳐야 기록이 맞는다). */
export function directVideoId(deps: DirectDeps, value: string): string {
  if (!/^[\w-]{1,64}$/.test(value)) {
    throw new ParamError('유튜브 영상 id가 아닙니다.');
  }
  if (ownIds(deps).has(value)) {
    throw new TransitionError('이 플랫폼에서 업로드한 영상입니다. 화면을 새로고침한 뒤 다시 시도하세요.');
  }
  return value;
}

/** 유튜브의 지금 상태. */
async function current(deps: DirectDeps, videoId: string): Promise<VideoCounts> {
  const [video] = await deps.youtube.api().counts([videoId]);
  if (video === undefined) {
    throw new NotFoundError('유튜브에서 영상을 찾을 수 없습니다(삭제됐을 수 있습니다).');
  }
  return video;
}

export async function setDirectPrivacy(deps: DirectDeps, videoId: string, privacy: Privacy): Promise<void> {
  await deps.youtube.api().setPrivacy(videoId, privacy);
}

/** 공개할 시각을 예약하거나 null 이면 취소한다. */
export async function scheduleDirect(deps: DirectDeps, videoId: string, publishAt: Date | null, now = Date.now()): Promise<void> {
  if (publishAt !== null) {
    checkPublishAt(publishAt, now);
  }
  const video = await current(deps, videoId);
  // 그사이 공개된 영상을 예약하거나 취소하려고 비공개로 되돌리지 않는다
  if (video.privacy !== 'private') {
    throw new TransitionError('비공개 영상만 공개를 예약할 수 있습니다. 화면을 새로고침하세요.');
  }
  if (publishAt === null && video.publishAt === null) {
    throw new TransitionError('예약한 공개가 없습니다. 화면을 새로고침하세요.');
  }
  await deps.youtube.api().setPrivacy(videoId, 'private', publishAt);
}

/** 썸네일을 유튜브에 넣는다. 유튜브가 거절하면 그 이유(채널 인증 전 등). */
export async function directThumbnail(deps: DirectDeps, videoId: string, bytes: Uint8Array, type: string): Promise<string | null> {
  checkThumbnail(bytes, type);
  try {
    await deps.youtube.api().setThumbnail(videoId, new Blob([bytes as Uint8Array<ArrayBuffer>]), type);
    return null;
  } catch (err) {
    if (!(err instanceof YouTubeApiError)) {
      throw err;
    }
    return err.message;
  }
}

/** 공개한 영상의 성과. 남기지 않으므로 펼칠 때마다 읽는다. */
export async function directPerformance(deps: DirectDeps, videoId: string, now = new Date()): Promise<PerformanceView> {
  const video = await current(deps, videoId);
  if (video.privacy !== 'public') {
    throw new TransitionError('공개한 영상만 성과를 볼 수 있습니다.');
  }
  const a = (await deps.youtube.analytics([videoId], [video.publishedAt], now)).get(videoId);
  const retention = a === undefined ? null : await readRetention(deps.youtube, videoId, video.publishedAt ?? now, now);
  return {
    readAt: now.getTime(),
    views: video.views,
    likes: video.likes,
    avgViewSec: a?.avgViewSec ?? null,
    avgViewPct: a?.avgViewPct ?? null,
    retention,
    videoSec: video.seconds,
    drops: retentionDrops(retention ?? [], video.seconds, []),
  };
}
