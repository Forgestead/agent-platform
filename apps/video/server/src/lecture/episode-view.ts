import { join } from 'node:path';

import type { CheckView } from '../api/check.ts';
import type { EpisodeView } from '../api/lecture.ts';
import { countChars } from '../api/reading.ts';
import type { EpisodeRow } from '../db/schema.ts';

/** 만든 영상과 그 첫 그림, 사람이 넣은 완성 파일의 첫 그림(편 폴더 안). */
export const MADE_VIDEO = 'episode.mp4';
export const MADE_POSTER = 'poster.png';
export const OWN_POSTER = 'own-poster.png';

/** 편을 부르는 말. 대본으로 만든 영상은 프로젝트에 하나라 편 번호가 없다. */
export function episodeName(row: Pick<EpisodeRow, 'source' | 'number'>): string {
  return row.source === 'SCRIPT' ? '영상' : `${row.number}편`;
}

/** 편의 렌더 결과가 놓이는 폴더(프로젝트 폴더 기준). */
export function episodeDir(number: number): string {
  return join('outputs', 'episodes', String(number));
}

/** 유튜브 영상 주소. */
export function youtubeUrl(videoId: string): string {
  return `https://youtu.be/${videoId}`;
}

/** 화면에 내는 편 하나. `uploadWaiting` 은 업로드 작업이 아직 시작하지 않았는가. */
export function episodeView(row: EpisodeRow, check: CheckView | null, uploadWaiting: boolean): EpisodeView {
  const file = (name: string) => `/api/projects/${row.projectId}/files/${episodeDir(row.number)}/${encodeURIComponent(name)}`;
  const narration = row.visual?.scenes.flatMap((s) => s.beats.map((b) => b.say)).join('') ?? '';
  return {
    id: row.id,
    projectId: row.projectId,
    number: row.number,
    title: row.title,
    goal: row.goal,
    covers: row.covers,
    targetSec: row.targetSec,
    source: row.source,
    ownVideo: row.ownFile !== null,
    scriptVersion: row.scriptVersion,
    status: row.status,
    uploadWaiting,
    error: row.error,
    visual: row.visual ?? null,
    check: row.ownFile === null ? check : null,
    narrationChars: countChars(narration),
    videoSec: row.videoSec,
    videoUrl: row.videoSec === null ? null : file(row.ownFile ?? MADE_VIDEO),
    posterUrl: row.videoSec === null ? null : file(row.ownFile === null ? MADE_POSTER : OWN_POSTER),
    youtube:
      row.youtubeId === null
        ? null
        : {
            videoId: row.youtubeId,
            url: youtubeUrl(row.youtubeId),
            privacy: row.youtubePrivacy ?? 'private',
            uploadedAt: (row.uploadedAt ?? row.createdAt).getTime(),
            publishAt: row.publishAt?.getTime() ?? null,
            schedulable: (row.youtubePrivacy ?? 'private') === 'private' && row.publishedAt === null,
            thumbnailError: row.thumbnailError,
          },
    createdAt: row.createdAt.getTime(),
  };
}
