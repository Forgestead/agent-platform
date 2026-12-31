import type { EpisodeService } from '../lecture/episode-service.ts';
import type { YouTubeService } from './youtube-service.ts';

/** 함께 올린 쇼츠의 공개 범위와 예약을 본편에 맞춘다. 본편은 이미 바뀌었으므로 실패는 던지지 않고 편에 남긴다. */
export async function followShort(
  deps: { readonly episodes: EpisodeService; readonly youtube: YouTubeService },
  id: number,
): Promise<void> {
  const row = deps.episodes.uploadedRow(id);
  if (row.shortYoutubeId === null) {
    return;
  }
  let error: string | null = null;
  try {
    await deps.youtube.api().setPrivacy(row.shortYoutubeId, row.youtubePrivacy ?? 'private', row.publishAt);
  } catch (err) {
    error = `쇼츠의 공개 범위를 바꾸지 못했습니다. ${err instanceof Error ? err.message : String(err)}`;
  }
  deps.episodes.shortFollowed(id, error);
}
