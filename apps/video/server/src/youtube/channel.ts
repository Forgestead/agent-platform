import type { ChannelVideo } from '../api/lecture.ts';
import type { ProjectRow } from '../db/schema.ts';
import { episodeDir, type EpisodeService } from '../lecture/episode-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { YouTubeService } from './youtube-service.ts';

export interface ChannelDeps {
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
}

/** 모든 프로젝트에서 유튜브에 업로드한 영상(새것부터). 이 플랫폼에서 업로드한 것만 안다. */
export function channelVideos(deps: ChannelDeps): ChannelVideo[] {
  const playlists = deps.youtube.playlistUrls();
  const projects = new Map<number, ProjectRow>();
  return deps.episodes.uploadedList().map((row) => {
    const project = projects.get(row.projectId) ?? deps.projects.get(row.projectId);
    projects.set(row.projectId, project);
    // 업로드할 때 정하는 재생목록 이름과 같다(`youtube-handlers.ts`)
    const course = project.course ?? project.name;
    return {
      episodeId: row.id,
      projectId: project.id,
      projectName: project.name,
      number: row.number,
      title: row.visual?.title ?? row.title,
      videoSec: row.videoSec,
      posterUrl: `/api/projects/${project.id}/files/${episodeDir(row.number)}/poster.png`,
      course,
      playlistUrl: playlists.get(course) ?? null,
      youtube: deps.episodes.view(row).youtube!,
    };
  });
}
