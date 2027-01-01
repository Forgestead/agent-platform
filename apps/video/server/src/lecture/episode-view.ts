import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

import type { CheckView } from '../api/check.ts';
import type { EpisodeView } from '../api/lecture.ts';
import { playlistName } from '../api/playlist.ts';
import type { PublishKit, PublishKitView } from '../api/publish-kit.ts';
import { countChars } from '../api/reading.ts';
import type { ReviewView } from '../api/review.ts';
import type { VideoStep } from '../api/screens.ts';
import type { Short, ShortView } from '../api/short.ts';
import type { Story, StoryView } from '../api/story.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { EpisodeRow, ProjectRow } from '../db/schema.ts';
import type { CoverInfo } from '../render/page.ts';

/** 만든 영상과 그 첫 그림, 사람이 넣은 완성 파일의 첫 그림(편 폴더 안). */
export const MADE_VIDEO = 'episode.mp4';
export const MADE_POSTER = 'poster.png';
export const OWN_POSTER = 'own-poster.png';
/** 썸네일 후보를 그려 두는 폴더(편 폴더 안). */
export const THUMBS = 'thumbs';
/** 쇼츠의 결과를 두는 폴더(편 폴더 안). 파일 이름은 본편과 같다. */
export const SHORT_DIR = 'short';

/** 사람이 직접 넣은 썸네일(편 폴더 안). 없으면 null. */
export function ownThumbnail(dir: string): { readonly name: string; readonly type: string } | null {
  if (existsSync(join(dir, 'thumbnail-custom.jpg'))) {
    return { name: 'thumbnail-custom.jpg', type: 'image/jpeg' };
  }
  return existsSync(join(dir, 'thumbnail-custom.png')) ? { name: 'thumbnail-custom.png', type: 'image/png' } : null;
}

/** 유튜브에 올릴 제목: 공개 준비에서 고른 것, 없으면 화면 설계의 제목. */
export function videoTitle(row: Pick<EpisodeRow, 'kit' | 'visual' | 'title'>): string {
  return row.kit?.titles[row.kit.title]?.title ?? row.visual?.title ?? row.title;
}

/** 쇼츠를 만들 수 있는가: 만든 영상에 다시 찍을 3D 장면이 있다. */
export function canShort(row: Pick<EpisodeRow, 'videoSec' | 'ownFile' | 'visual'>): boolean {
  return row.videoSec !== null && row.ownFile === null && (row.visual?.scenes.some((s) => s.world != null) ?? false);
}

/** 지금 업로드할 수 있는 쇼츠의 제목. 쓰지 않기로 했거나 아직 없으면 null. */
export function shortTitle(short: Short | null): string | null {
  return short === null || !short.use || short.state === 'MAKING' ? null : (short.video?.titles[short.video.title]?.title ?? null);
}

/** 안내 글에서 영상을 부르는 말. */
export function episodeName(row: Pick<EpisodeRow, 'source'>): string {
  return row.source === 'SCRIPT' ? '영상' : '이 영상';
}

/** 편의 렌더 결과가 놓이는 폴더(프로젝트 폴더 기준). */
export function episodeDir(number: number): string {
  return join('outputs', 'episodes', String(number));
}

/** 유튜브 영상 주소. */
export function youtubeUrl(videoId: string): string {
  return `https://youtu.be/${videoId}`;
}

/** 제목 화면과 썸네일에 적는 것. 차례 번호와 묶음 이름은 시청자에게 보이지 않는다. */
export function coverOf(
  row: EpisodeRow,
  visual: EpisodeVisual,
  project: Pick<ProjectRow, 'name' | 'course' | 'look' | 'music'>,
): CoverInfo {
  const style = { look: project.look, music: project.music };
  return row.source === 'SCRIPT'
    ? { title: visual.title, series: project.course, ...style }
    : { title: visual.title, series: playlistName(project), ...style };
}

/** 지적의 정지 화면을 그림 주소로 바꾼다. 같은 이름으로 다시 찍으므로 검증 번호를 붙여 옛 그림이 보이지 않게 한다. */
function withUrls(review: ReviewView, file: (name: string) => string): ReviewView {
  const url = (still: string | null) => (still === null ? null : `${file(still)}?v=${review.id}`);
  return {
    ...review,
    findings: review.findings.map((f) => ({ ...f, still: url(f.still) })),
    fixed: review.fixed.map((f) => ({ ...f, still: null })),
  };
}

/** 편 폴더의 파일을 화면이 읽는 주소. */
function fileUrl(projectId: number, number: number): (name: string) => string {
  return (name) => `/api/projects/${projectId}/files/${episodeDir(number)}/${name.split('/').map(encodeURIComponent).join('/')}`;
}

/** 목록에 보일 그림: 고른 썸네일, 없으면 영상의 첫 그림. `dir` 은 프로젝트 폴더다. */
export function coverUrl(projectId: number, row: Pick<EpisodeRow, 'number' | 'kit' | 'ownFile' | 'videoSec'>, dir: string): string {
  const file = fileUrl(projectId, row.number);
  const kit = row.kit === null ? null : kitView(row.kit, join(dir, episodeDir(row.number)), file);
  const picked = kit === null ? null : kit.thumbnail === null ? kit.ownImageUrl : (kit.thumbnails[kit.thumbnail]?.url ?? null);
  return picked ?? `${file(row.ownFile === null ? MADE_POSTER : OWN_POSTER)}?v=${row.videoSec ?? 0}`;
}

/** 화면에 내는 영상 하나. `position` 은 재생목록에서 몇째인가, `uploadWaiting` 은 업로드 작업이 아직 시작하지 않았는가, `dir` 은 편 폴더의 절대 경로다. */
export function episodeView(
  row: EpisodeRow,
  position: number,
  check: CheckView | null,
  review: ReviewView | null,
  { uploadWaiting, failedStep }: { readonly uploadWaiting: boolean; readonly failedStep: VideoStep | null },
  dir: string,
): EpisodeView {
  const file = fileUrl(row.projectId, row.number);
  const narration = row.visual?.scenes.flatMap((s) => s.beats.map((b) => b.say)).join('') ?? '';
  return {
    id: row.id,
    projectId: row.projectId,
    groupId: row.groupId,
    number: position,
    title: row.title,
    goal: row.goal,
    covers: row.covers,
    targetSec: row.targetSec,
    source: row.source,
    ownVideo: row.ownFile !== null,
    scriptVersion: row.scriptVersion,
    status: row.status,
    uploadWaiting,
    failedStep,
    note: row.note,
    error: row.error,
    story: row.story === null ? null : storyView(row.story),
    experience: row.experience,
    visual: row.visual ?? null,
    check: row.ownFile === null ? check : null,
    review: row.ownFile === null && review !== null ? withUrls(review, file) : null,
    narrationChars: countChars(narration),
    videoSec: row.videoSec,
    videoUrl: row.videoSec === null ? null : file(row.ownFile ?? MADE_VIDEO),
    posterUrl: row.videoSec === null ? null : file(row.ownFile === null ? MADE_POSTER : OWN_POSTER),
    kit: row.kit === null ? null : kitView(row.kit, dir, file),
    short: row.short === null ? null : shortView(row.short, file),
    canShort: canShort(row),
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
            shortUrl: row.shortYoutubeId === null ? null : youtubeUrl(row.shortYoutubeId),
            shortError: row.shortYoutubeError,
          },
    createdAt: row.createdAt.getTime(),
  };
}

function storyView({ parts: _, ...story }: Story): StoryView {
  return story;
}

function shortView({ state, error, use, video }: Short, file: (name: string) => string): ShortView {
  if (video === null) {
    return { state, error, use, video };
  }
  // 이름이 늘 같으므로 다시 만들면 주소가 바뀌게 한다
  const url = (name: string) => `${file(`${SHORT_DIR}/${name}`)}?v=${Bun.hash.crc32(JSON.stringify(video.visual))}-${video.seconds}`;
  const { visual: _, beats, ...rest } = video;
  return {
    state,
    error,
    use,
    video: {
      ...rest,
      beats: beats.map(({ still, ...b }) => ({ ...b, stillUrl: still === null ? null : url(still) })),
      videoUrl: url(MADE_VIDEO),
      posterUrl: url(MADE_POSTER),
    },
  };
}

function kitView(kit: PublishKit, dir: string, file: (name: string) => string): PublishKitView {
  const own = ownThumbnail(dir);
  return {
    ...kit,
    thumbnails: kit.thumbnails.map((t) => ({ ...t, url: file(`${THUMBS}/${t.file}`) })),
    // 이름이 늘 같으므로 새로 넣으면 주소가 바뀌게 한다
    ownImageUrl: own === null ? null : `${file(own.name)}?v=${Math.round(statSync(join(dir, own.name)).mtimeMs)}`,
  };
}
