import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import { THUMBNAIL_MAX_BYTES } from '../api/lecture.ts';
import type { AppConfig } from '../config/config.ts';
import { episodeDir, type EpisodeJobInput, type EpisodeService } from '../lecture/episode-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import { findFfmpeg } from '../render/tools-locate.ts';
import { episodeMeta } from './video-meta.ts';
import { YouTubeApiError, type YouTubeClient } from './youtube-client.ts';
import type { YouTubeService } from './youtube-service.ts';

export interface YouTubeHandlerDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
}

export function registerYouTubeHandlers(queue: JobLanes, deps: YouTubeHandlerDeps): void {
  queue.handle('UPLOAD', (job, ctx) => uploadJob(deps, job, ctx));
}

/**
 * 편 하나를 유튜브에 비공개로 올린다: 영상 -> 자막 -> 썸네일 -> 과목 재생목록. 영상이 올라간 뒤의 단계가 실패해도
 * 작업은 실패로 끝내지 않는다(다시 하면 같은 영상이 또 올라간다). 그 단계의 실패는 작업 기록과 편의 썸네일 오류로 남긴다.
 */
async function uploadJob(deps: YouTubeHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const { episodeId } = job.input as EpisodeJobInput;
  const row = deps.episodes.get(episodeId);
  const project = deps.projects.get(row.projectId);
  const dir = join(deps.projects.dirOf(row.projectId), episodeDir(row.number));
  const video = join(dir, 'episode.mp4');
  if (!existsSync(video)) {
    throw new Error(`${row.number}편 영상 파일이 없습니다. 영상을 다시 만드세요.`);
  }
  const api = deps.youtube.api();
  const course = project.course ?? project.name;
  const meta = episodeMeta({
    title: row.visual?.title ?? row.title,
    goal: row.goal,
    number: row.number,
    course,
    lecture: project.name,
    chapters: row.chapters ?? [],
  });

  ctx.emit('INFO', '영상을 올립니다(비공개).');
  const videoId = await api.uploadVideo(Bun.file(video), meta, ctx.signal);
  ctx.emit('INFO', `올렸습니다: https://youtu.be/${videoId}`);

  const captions = join(dir, 'captions.srt');
  if (existsSync(captions)) {
    await step(ctx, '자막', () => readFile(captions, 'utf8').then((srt) => api.insertCaption(videoId, srt)));
  }
  const thumbnailError = await setThumbnail(deps, api, videoId, dir, ctx);
  await step(ctx, '재생목록', () => addToCourse(deps.youtube, api, course, videoId));

  deps.episodes.uploaded(episodeId, videoId, thumbnailError);
  return { episodeId, videoId, thumbnailError };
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

/** 썸네일: 사람이 고른 그림(`thumbnail-custom.*`)이 있으면 그것, 없으면 렌더의 `poster.png` 를 1280x720 JPEG 로 줄여 넣는다(ffmpeg 가 없으면 2MB 안의 PNG 만). */
export async function setThumbnail(
  deps: Pick<YouTubeHandlerDeps, 'config' | 'episodes'>,
  api: YouTubeClient,
  videoId: string,
  dir: string,
  ctx: JobContext | null,
): Promise<string | null> {
  const run = async () => {
    const image = await thumbnailFile(deps.config, dir);
    if (image === null) {
      throw new Error('썸네일 바탕(poster.png)이 없거나 2MB 를 넘습니다.');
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

async function thumbnailFile(config: AppConfig, dir: string): Promise<{ path: string; type: string } | null> {
  for (const [ext, type] of [
    ['jpg', 'image/jpeg'],
    ['png', 'image/png'],
  ] as const) {
    const custom = join(dir, `thumbnail-custom.${ext}`);
    if (existsSync(custom)) {
      return { path: custom, type };
    }
  }
  const poster = join(dir, 'poster.png');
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
