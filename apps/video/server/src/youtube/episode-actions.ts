import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ParamError } from '@forgestead/agent-core/http/params.ts';

import { type Privacy, THUMBNAIL_MAX_BYTES } from '../api/lecture.ts';
import type { AppConfig } from '../config/config.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { episodeDir } from '../lecture/episode-view.ts';
import type { ProjectService } from '../project/project-service.ts';
import { ytDescription, ytTitle } from './video-meta.ts';
import { posterOf, setThumbnail } from './youtube-handlers.ts';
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
  deps.episodes.privacyChanged(id, privacy);
}

/** 올린 편의 제목, 설명을 유튜브에서 고친다. */
export async function updateEpisodeText(
  deps: EpisodeActionDeps,
  id: number,
  title: string,
  description: string,
): Promise<{ title: string; description: string }> {
  const row = deps.episodes.uploadedRow(id);
  const t = ytTitle(title);
  if (t === '') {
    throw new ParamError('제목을 입력하세요.');
  }
  const d = ytDescription(description);
  await deps.youtube.api().updateSnippet(row.youtubeId, t, d);
  return { title: t, description: d };
}

const IMAGE_TYPES: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/png': 'png' };

/** 사람이 고른 썸네일(JPEG, PNG, 2MB 까지)을 편 폴더에 `thumbnail-custom.<jpg|png>` 로 두고 유튜브에 넣는다(다시 올릴 때도 쓴다). */
export async function replaceThumbnail(deps: EpisodeActionDeps, id: number, bytes: Uint8Array, type: string): Promise<string | null> {
  const row = deps.episodes.uploadedRow(id);
  if (IMAGE_TYPES[type] === undefined) {
    throw new ParamError('썸네일은 JPEG나 PNG만 됩니다.');
  }
  if (bytes.length === 0 || bytes.length > THUMBNAIL_MAX_BYTES) {
    throw new ParamError('썸네일은 2MB 까지입니다.');
  }
  const dir = join(deps.projects.dirOf(row.projectId), episodeDir(row.number));
  await mkdir(dir, { recursive: true });
  for (const ext of Object.values(IMAGE_TYPES)) {
    await rm(join(dir, `thumbnail-custom.${ext}`), { force: true });
  }
  await writeFile(join(dir, `thumbnail-custom.${IMAGE_TYPES[type]}`), bytes);
  const error = await setThumbnail(deps, deps.youtube.api(), row.youtubeId, dir, posterOf(row), null);
  deps.episodes.thumbnailSet(id, error);
  return error;
}
