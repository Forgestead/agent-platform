import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import { THUMBNAIL_MAX_BYTES } from '../api/lecture.ts';
import type { AppConfig } from '../config/config.ts';
import type { EpisodeRow } from '../db/schema.ts';
import { UPLOAD_KIND } from '../jobs/lanes.ts';
import type { ShortUpload } from '../lecture/episode-records.ts';
import type { EpisodeJobInput, EpisodeService } from '../lecture/episode-service.ts';
import {
  episodeDir,
  episodeName,
  MADE_POSTER,
  MADE_VIDEO,
  OWN_POSTER,
  ownThumbnail,
  SHORT_DIR,
  shortTitle,
  THUMBS,
  videoTitle,
  youtubeUrl,
} from '../lecture/episode-view.ts';
import type { ProjectService } from '../project/project-service.ts';
import { findFfmpeg } from '../render/tools-locate.ts';
import { followShort } from './follow-short.ts';
import { episodeMeta, singleMeta } from './video-meta.ts';
import { YouTubeApiError, type YouTubeClient } from './youtube-client.ts';
import type { YouTubeService } from './youtube-service.ts';

export interface YouTubeHandlerDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
}

export function registerYouTubeHandlers(queue: JobLanes, deps: YouTubeHandlerDeps): void {
  queue.handle(UPLOAD_KIND, (job, ctx) => uploadJob(deps, job, ctx));
}

/**
 * 편 하나를 유튜브에 비공개로 올린다: 영상 -> 자막 -> 썸네일 -> 과목 재생목록 -> 쇼츠. 영상이 올라간 뒤의 단계가 실패해도
 * 작업은 실패로 끝내지 않는다(다시 하면 같은 영상이 또 올라간다). 그 단계의 실패는 작업 기록과 편의 썸네일 오류로 남긴다.
 */
async function uploadJob(deps: YouTubeHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const { episodeId, shortOnly } = job.input as EpisodeJobInput;
  const row = deps.episodes.get(episodeId);
  const project = deps.projects.get(row.projectId);
  const dir = join(deps.projects.dirOf(row.projectId), episodeDir(row.number));
  if (shortOnly === true && row.youtubeId !== null) {
    const short = await uploadShort(deps.youtube.api(), row, row.youtubeId, dir, ctx);
    deps.episodes.shortUploaded(episodeId, short);
    // 사람이 본편을 이미 공개했거나 예약했으면 그것을 따른다
    if (short.videoId !== null && (row.youtubePrivacy !== 'private' || row.publishAt !== null)) {
      await followShort(deps, episodeId);
    }
    return { episodeId, ...short };
  }
  const own = row.ownFile;
  const video = join(dir, own ?? MADE_VIDEO);
  if (!existsSync(video)) {
    throw new Error(`${episodeName(row)} 파일이 없습니다. ${own === null ? '영상을 다시 생성하세요.' : '완성 파일을 다시 업로드하세요.'}`);
  }
  const api = deps.youtube.api();
  // 영상 하나면 과목을 정했을 때만 재생목록에 넣는다
  const single = row.source === 'SCRIPT';
  const course = project.course ?? (single ? null : project.name);
  const text = {
    title: videoTitle(row),
    goal: row.kit?.description ?? row.goal,
    tags: row.kit?.tags ?? [],
    chapters: row.chapters ?? [],
    ownFile: own,
  };
  const meta =
    single || course === null
      ? singleMeta({ ...text, course })
      : episodeMeta({ ...text, number: row.number, course, lecture: project.name });

  ctx.emit('INFO', '영상을 올립니다(비공개).');
  const videoId = await api.uploadVideo(Bun.file(video), meta, ctx.signal);
  ctx.emit('INFO', `올렸습니다: https://youtu.be/${videoId}`);

  const captions = join(dir, 'captions.srt');
  // 자막은 만든 영상의 것이다. 완성 파일을 넣었으면 앞에 만든 영상의 자막이 남아 있을 수 있다
  if (own === null && existsSync(captions)) {
    await step(ctx, '자막', () => readFile(captions, 'utf8').then((srt) => api.insertCaption(videoId, srt)));
  }
  const thumbnailError = await setThumbnail(deps, api, videoId, dir, row, ctx);
  if (course !== null) {
    await step(ctx, '재생목록', () => addToCourse(deps.youtube, api, course, videoId));
  }

  const short = shortTitle(row.short) === null ? undefined : await uploadShort(api, row, videoId, dir, ctx);
  deps.episodes.uploaded(episodeId, videoId, thumbnailError, short);
  return { episodeId, videoId, thumbnailError };
}

/** 쇼츠를 비공개로 올린다. 설명에 본편의 주소를 넣는다. */
async function uploadShort(
  api: YouTubeClient,
  row: EpisodeRow,
  mainId: string,
  episodePath: string,
  ctx: JobContext,
): Promise<ShortUpload> {
  const dir = join(episodePath, SHORT_DIR);
  let videoId: string | null = null;
  const error = await step(ctx, '쇼츠', async () => {
    const meta = singleMeta({
      title: shortTitle(row.short) ?? videoTitle(row),
      goal: `본편: ${videoTitle(row)}\n${youtubeUrl(mainId)}\n\n${row.kit?.description ?? row.goal}`,
      tags: row.kit?.tags ?? [],
      course: null,
      chapters: [],
      ownFile: null,
    });
    videoId = await api.uploadVideo(Bun.file(join(dir, MADE_VIDEO)), meta, ctx.signal);
  });
  const captions = join(dir, 'captions.srt');
  if (videoId !== null && existsSync(captions)) {
    const id: string = videoId;
    await step(ctx, '쇼츠 자막', () => readFile(captions, 'utf8').then((srt) => api.insertCaption(id, srt)));
  }
  return { videoId, error: error === null ? null : `쇼츠를 업로드하지 못했습니다. ${error}` };
}

/** 영상 뒤 단계 하나. 실패하면 이유를 작업 기록에 남기고 이어 간다. */
async function step(ctx: JobContext, name: string, run: () => Promise<void>): Promise<string | null> {
  try {
    await run();
    ctx.emit('INFO', `${name}: 넣었습니다.`);
    return null;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    ctx.emit('INFO', `${name}: 넣지 못했습니다(${why}).`);
    return why;
  }
}

/** 썸네일 바탕: 완성 파일을 넣었으면 그 첫 그림, 아니면 만든 영상의 것. */
function posterOf(row: { readonly ownFile: string | null }): string {
  return row.ownFile === null ? MADE_POSTER : OWN_POSTER;
}

/** 썸네일: 공개 준비에서 고른 후보, 아니면 직접 넣은 그림(`thumbnail-custom.*`), 둘 다 없으면 영상의 첫 그림을 1280x720 JPEG 로 줄여 넣는다(ffmpeg 가 없으면 2MB 안의 PNG 만). */
export async function setThumbnail(
  deps: Pick<YouTubeHandlerDeps, 'config' | 'episodes'>,
  api: YouTubeClient,
  videoId: string,
  dir: string,
  row: Pick<EpisodeRow, 'kit' | 'ownFile'>,
  ctx: JobContext | null,
): Promise<string | null> {
  const run = async () => {
    const image = await thumbnailFile(deps.config, dir, row);
    if (image === null) {
      throw new Error('썸네일로 쓸 그림이 없거나 2MB 를 넘습니다.');
    }
    await api.setThumbnail(videoId, Bun.file(image.path), image.type);
  };
  if (ctx !== null) {
    return step(ctx, '썸네일', run);
  }
  try {
    await run();
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

async function thumbnailFile(
  config: AppConfig,
  dir: string,
  row: Pick<EpisodeRow, 'kit' | 'ownFile'>,
): Promise<{ path: string; type: string } | null> {
  const picked = row.kit === null || row.kit.thumbnail === null ? undefined : row.kit.thumbnails[row.kit.thumbnail];
  if (picked !== undefined && existsSync(join(dir, THUMBS, picked.file))) {
    return { path: join(dir, THUMBS, picked.file), type: 'image/jpeg' };
  }
  const own = ownThumbnail(dir);
  if (own !== null) {
    return { path: join(dir, own.name), type: own.type };
  }
  const poster = join(dir, posterOf(row));
  if (!existsSync(poster)) {
    return null;
  }
  const ffmpeg = findFfmpeg(config.ffmpeg);
  if (ffmpeg !== null) {
    const out = join(dir, 'thumbnail.jpg');
    const proc = Bun.spawn([ffmpeg, '-y', '-loglevel', 'error', '-i', poster, '-vf', 'scale=1280:720', '-q:v', '3', out], {
      stdout: 'ignore',
      stderr: 'ignore',
      env: cleanEnv(),
    });
    if ((await proc.exited) === 0 && existsSync(out) && statSync(out).size <= THUMBNAIL_MAX_BYTES) {
      return { path: out, type: 'image/jpeg' };
    }
  }
  return statSync(poster).size <= THUMBNAIL_MAX_BYTES ? { path: poster, type: 'image/png' } : null;
}

/** 과목 재생목록에 넣는다. 사람이 유튜브에서 재생목록을 지웠으면(404) 새로 만들어 한 번 더. */
async function addToCourse(youtube: YouTubeService, api: YouTubeClient, course: string, videoId: string): Promise<void> {
  const playlistId = await youtube.playlistFor(course, api);
  try {
    await api.addToPlaylist(playlistId, videoId);
  } catch (err) {
    if (!(err instanceof YouTubeApiError) || err.status !== 404) {
      throw err;
    }
    youtube.forgetPlaylist(course);
    await api.addToPlaylist(await youtube.playlistFor(course, api), videoId);
  }
}
