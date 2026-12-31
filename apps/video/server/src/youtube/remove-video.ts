import type { RemovedVideo, RemoveOutcome } from '../api/lecture.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import { YouTubeApiError, type YouTubeClient } from './youtube-client.ts';
import type { YouTubeService } from './youtube-service.ts';

/** 유튜브에서 영상 내리기. 「채널」과 「업로드」의 삭제, 프로젝트 삭제가 함께 쓴다. */
export interface RemoveDeps {
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
}

const missing = (err: unknown) => err instanceof YouTubeApiError && err.status === 404;

/** 삭제가 거절됐을 때 비공개로 돌려 볼 만한가. 한도를 다 썼거나 연결이 풀렸으면 그것도 되지 않는다. */
function refused(err: unknown): err is YouTubeApiError {
  return err instanceof YouTubeApiError && err.status !== 401 && err.reason !== 'quotaExceeded';
}

/** 삭제한다. 이미 없으면 `GONE`. 유튜브가 거절하면 비공개로 바꿔 한 번 더 삭제하고, 그래도 안 되면 비공개로 둔다(`HIDDEN`). */
async function takeDown(api: YouTubeClient, videoId: string): Promise<RemovedVideo> {
  const remove = async (): Promise<RemoveOutcome> => {
    try {
      await api.deleteVideo(videoId);
      return 'DELETED';
    } catch (err) {
      if (missing(err)) {
        return 'GONE';
      }
      throw err;
    }
  };
  const [video] = await api.counts([videoId]);
  if (video === undefined) {
    return { outcome: 'GONE', reason: null };
  }
  try {
    return { outcome: await remove(), reason: null };
  } catch (err) {
    // 이미 비공개면 더 내릴 것이 없다. 예약이 있으면 시각이 됐을 때 공개되므로 풀어야 한다
    if (!refused(err) || (video.privacy === 'private' && video.publishAt === null)) {
      throw err;
    }
    try {
      await api.setPrivacy(videoId, 'private');
    } catch {
      throw err;
    }
    try {
      return { outcome: await remove(), reason: null };
    } catch {
      return { outcome: 'HIDDEN', reason: err.message };
    }
  }
}

/** 이 플랫폼에서 올린 영상을 내리고 기록을 맞춘다. 만든 영상 파일은 프로젝트에 남아 다시 업로드할 수 있다. */
async function removeUpload(deps: RemoveDeps, id: number): Promise<RemovedVideo> {
  const { youtubeId, shortYoutubeId } = deps.episodes.uploadedRow(id);
  const api = deps.youtube.api();
  // 쇼츠가 먼저다. 내리지 못하면 본편과 기록이 남아 다시 할 수 있다
  if (shortYoutubeId !== null) {
    await takeDown(api, shortYoutubeId);
    deps.episodes.shortRemoved(id);
  }
  const removed = await takeDown(api, youtubeId);
  if (removed.outcome === 'HIDDEN') {
    deps.episodes.publicationChanged(id, { privacy: 'private', publishAt: null });
  } else {
    deps.episodes.uploadRemoved(id, youtubeId);
  }
  return removed;
}

export async function removeEpisodeVideo(deps: RemoveDeps, id: number): Promise<RemovedVideo> {
  deps.episodes.assertRemovable(id);
  return removeUpload(deps, id);
}

/** 직접 올린 영상. 기록이 없어 유튜브에서만 내린다. */
export function removeDirectVideo(deps: Pick<RemoveDeps, 'youtube'>, videoId: string): Promise<RemovedVideo> {
  return takeDown(deps.youtube.api(), videoId);
}

/**
 * 프로젝트의 영상을 유튜브에서 모두 내린 뒤 프로젝트를 삭제한다. 내리지 못한 영상이 있으면 던지고 프로젝트를 남긴다(기록이 없어지면
 * 여기서 다시 내릴 수 없다). 삭제가 안 돼 비공개로 둔 영상의 수를 돌려준다.
 */
export async function removeProjectWithVideos(deps: RemoveDeps, projectId: number): Promise<{ hidden: number }> {
  deps.projects.get(projectId);
  const seen = new Set<string>();
  let hidden = 0;
  // 기다리는 사이에 올라간 영상도 내리게 매번 다시 읽는다
  const next = () => deps.episodes.list(projectId).find((e) => e.youtubeId !== null && !seen.has(e.youtubeId));
  for (let row = next(); row !== undefined; row = next()) {
    seen.add(row.youtubeId!);
    hidden += (await removeUpload(deps, row.id)).outcome === 'HIDDEN' ? 1 : 0;
  }
  deps.projects.remove(projectId);
  return { hidden };
}
