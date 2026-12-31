import type { ChannelVideo } from '../api/lecture.ts';
import type { ProjectRow } from '../db/schema.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { videoTitle } from '../lecture/episode-view.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { YouTubeService } from './youtube-service.ts';

/** 재생목록에 넣지 않은 영상의 묶음 이름. */
export const SINGLE_VIDEOS = '재생목록 없음';

export interface ChannelDeps {
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
}

/** 모든 프로젝트에서 유튜브에 업로드한 영상(새것부터). 유튜브에서 직접 올린 것은 `direct-videos.ts` 가 읽는다. */
export function channelVideos(deps: ChannelDeps): ChannelVideo[] {
  const playlists = deps.youtube.playlistUrls();
  const projects = new Map<number, ProjectRow>();
  return deps.episodes.uploadedList().map((row) => {
    const project = projects.get(row.projectId) ?? deps.projects.get(row.projectId);
    projects.set(row.projectId, project);
    // 업로드할 때 정하는 재생목록 이름과 같다(`youtube-handlers.ts`)
    const single = row.source === 'SCRIPT';
    const course = project.course ?? (single ? SINGLE_VIDEOS : project.name);
    const view = deps.episodes.view(row);
    return {
      episodeId: row.id,
      projectId: project.id,
      projectName: project.name,
      number: single ? null : row.number,
      title: videoTitle(row),
      videoSec: row.videoSec,
      posterUrl: view.posterUrl,
      course,
      playlistUrl: playlists.get(course) ?? null,
      youtube: view.youtube!,
    };
  });
}
