import { join } from 'node:path';

import { ParamError } from '@forgestead/agent-core/http/params.ts';

import { type Privacy, SCHEDULE_MIN_AHEAD_MS, THUMBNAIL_MAX_BYTES } from '../api/lecture.ts';
import type { AppConfig } from '../config/config.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { episodeDir } from '../lecture/episode-view.ts';
import type { ProjectService } from '../project/project-service.ts';
import { writeOwnThumbnail } from '../publish/kit-actions.ts';
import { TransitionError } from '../stage/machine.ts';
import { followShort } from './follow-short.ts';
import { ytDescription, ytTitle } from './video-meta.ts';
import { setThumbnail } from './youtube-handlers.ts';
import type { YouTubeService } from './youtube-service.ts';

export interface EpisodeActionDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
}

/** 올린 편의 공개 범위를 바꾼다(확인 뒤 「공개」 단추). */
export async function setEpisodePrivacy(deps: EpisodeActionDeps, id: number, privacy: Privacy): Promise<void> {
  const row = deps.episodes.uploadedRow(id);
  await deps.youtube.api().setPrivacy(row.youtubeId, privacy);
  deps.episodes.publicationChanged(id, { privacy, publishAt: null });
  await followShort(deps, id);
}

/** 지난 시각을 보내면 유튜브가 바로 공개하므로 보내기 전에 거절한다. */
export function checkPublishAt(publishAt: Date, now: number): void {
  if (publishAt.getTime() < now + SCHEDULE_MIN_AHEAD_MS) {
    throw new ParamError(`지금부터 ${SCHEDULE_MIN_AHEAD_MS / 60_000}분 뒤보다 늦은 시각을 선택하세요.`);
  }
}

/** 공개할 시각을 예약하거나(다시 하면 바뀐다) null 이면 취소한다. 시각이 되면 유튜브가 공개하므로 이 PC 가 꺼져 있어도 된다. */
export async function scheduleEpisode(deps: EpisodeActionDeps, id: number, publishAt: Date | null, now = Date.now()): Promise<void> {
  const row = deps.episodes.uploadedRow(id);
  if (publishAt !== null) {
    checkPublishAt(publishAt, now);
    if ((row.youtubePrivacy ?? 'private') !== 'private' || row.publishedAt !== null) {
      throw new TransitionError('한 번도 공개하지 않은 비공개 영상만 공개를 예약할 수 있습니다.');
    }
  } else if (row.publishAt === null) {
    throw new TransitionError('예약한 공개가 없습니다. 화면을 새로고침하세요.');
  }
  await deps.youtube.api().setPrivacy(row.youtubeId, 'private', publishAt);
  deps.episodes.publicationChanged(id, { privacy: 'private', publishAt });
  await followShort(deps, id);
}

/** 올린 편의 제목, 설명을 유튜브에서 고친다. */
export async function updateEpisodeText(
  deps: EpisodeActionDeps,
  id: number,
  title: string,
  description: string,
): Promise<{ title: string; description: string }> {
  return updateText(deps.youtube, deps.episodes.uploadedRow(id).youtubeId, title, description);
}

/** 유튜브가 받는 모양으로 다듬어 고치고, 실제로 넣은 것을 돌려준다. */
export async function updateText(
  youtube: YouTubeService,
  videoId: string,
  title: string,
  description: string,
): Promise<{ title: string; description: string }> {
  const t = ytTitle(title);
  if (t === '') {
    throw new ParamError('제목을 입력하세요.');
  }
  const d = ytDescription(description);
  await youtube.api().updateSnippet(videoId, t, d);
  return { title: t, description: d };
}

const IMAGE_TYPES: readonly string[] = ['image/jpeg', 'image/png'];

export function checkThumbnail(bytes: Uint8Array, type: string): void {
  if (!IMAGE_TYPES.includes(type)) {
    throw new ParamError('썸네일은 JPEG나 PNG만 됩니다.');
  }
  if (bytes.length === 0 || bytes.length > THUMBNAIL_MAX_BYTES) {
    throw new ParamError('썸네일은 2MB 까지입니다.');
  }
}

/** 사람이 고른 썸네일(JPEG, PNG, 2MB 까지)을 편 폴더에 `thumbnail-custom.<jpg|png>` 로 두고 유튜브에 넣는다(다시 올릴 때도 쓴다). */
export async function replaceThumbnail(deps: EpisodeActionDeps, id: number, bytes: Uint8Array, type: string): Promise<string | null> {
  const row = deps.episodes.uploadedRow(id);
  checkThumbnail(bytes, type);
  await writeOwnThumbnail(join(deps.projects.dirOf(row.projectId), episodeDir(row.number)), bytes, type);
  deps.episodes.ownImagePicked(id);
  return applyThumbnail(deps, id);
}

/** 고른 썸네일을 유튜브에 다시 넣는다(채널 인증 전이라 거절된 것을 인증한 뒤 다시). */
export async function applyThumbnail(deps: EpisodeActionDeps, id: number): Promise<string | null> {
  const row = deps.episodes.uploadedRow(id);
  const dir = join(deps.projects.dirOf(row.projectId), episodeDir(row.number));
  const error = await setThumbnail(deps, deps.youtube.api(), row.youtubeId, dir, row, null);
  deps.episodes.thumbnailSet(id, error);
  return error;
}
