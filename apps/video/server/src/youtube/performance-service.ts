import { log } from '@forgestead/agent-core/log.ts';

import type { PerformanceView, RetentionPoint } from '../api/performance.ts';
import type { EpisodeRow } from '../db/schema.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { TransitionError } from '../stage/machine.ts';
import { GoogleAuthError } from './google-oauth.ts';
import { retentionDrops } from './retention.ts';
import { YouTubeApiError } from './youtube-client.ts';
import { isoDate, type YouTubeService } from './youtube-service.ts';

/** 이보다 새로 읽은 성과는 다시 읽지 않는다(유튜브 분석은 하루에 한 번쯤 바뀐다). */
export const FRESH_MS = 12 * 60 * 60 * 1000;
/** 근거로 쓰는 영상의 수(새로 업로드한 것부터). */
export const PERFORMANCE_VIDEOS = 12;

type Uploaded = EpisodeRow & { youtubeId: string };

export interface PerformanceDeps {
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
}

/** 공개한 영상의 성과(조회, 시청 비율, 시청 지속)를 읽어 편에 남긴다. 새 기획과 주제 후보가 이것을 근거로 쓴다. */
export class PerformanceService {
  constructor(private readonly deps: PerformanceDeps) {}

  /** 근거로 쓸 영상: 공개했고 성과를 읽은 것. */
  list(): EpisodeRow[] {
    return this.published().filter((r) => r.performance !== null && r.performance.views > 0);
  }

  /** 편 하나의 성과(화면). 오래됐으면 다시 읽는다. */
  async read(id: number): Promise<PerformanceView> {
    const row = this.deps.episodes.uploadedRow(id);
    if (row.publishedAt === null && row.youtubePrivacy !== 'public') {
      throw new TransitionError('공개한 영상만 성과를 볼 수 있습니다.');
    }
    if (!fresh(row)) {
      await this.fetch([row]);
    }
    const view = performanceView(this.deps.episodes.get(id));
    if (view === null) {
      throw new TransitionError('유튜브에서 이 영상을 찾을 수 없습니다(삭제됐을 수 있습니다).');
    }
    return view;
  }

  /** 오래된 성과를 다시 읽는다. 연결이 없거나 읽지 못하면 앞에 읽은 것을 쓴다(작업을 막지 않는다). */
  async refresh(): Promise<void> {
    const old = this.published().filter((r) => !fresh(r));
    if (old.length === 0 || !this.deps.youtube.connected()) {
      return;
    }
    try {
      await this.fetch(old);
    } catch (err) {
      if (!(err instanceof YouTubeApiError || err instanceof GoogleAuthError || err instanceof TypeError)) {
        throw err;
      }
      log.warn(`유튜브 성과를 불러오지 못해 앞에 읽은 것을 씁니다: ${err.message}`);
    }
  }

  private published(): Uploaded[] {
    const rows = this.deps.episodes.uploadedList() as Uploaded[];
    return rows.filter((r) => r.publishedAt !== null || r.youtubePrivacy === 'public').slice(0, PERFORMANCE_VIDEOS);
  }

  private async fetch(rows: readonly Uploaded[]): Promise<void> {
    const { episodes, youtube } = this.deps;
    const now = new Date();
    const stats = await youtube.stats(rows, (id, to) => episodes.publicationChanged(id, to), now);
    for (const s of stats) {
      const row = rows.find((r) => r.id === s.episodeId)!;
      if (!s.found) {
        continue;
      }
      episodes.performanceRead(row.id, {
        readAt: now.getTime(),
        views: s.views,
        likes: s.likes,
        avgViewSec: s.avgViewSec,
        avgViewPct: s.avgViewPct,
        retention: s.avgViewPct === null ? null : await readRetention(youtube, row.youtubeId, row.uploadedAt ?? row.createdAt, now),
      });
    }
  }
}

/** 시청 지속. 조회가 적어 없거나 읽지 못하면 null. */
export async function readRetention(youtube: YouTubeService, videoId: string, since: Date, now: Date): Promise<RetentionPoint[] | null> {
  try {
    const points = await youtube.api().retention(videoId, isoDate(since), isoDate(now));
    return points.length === 0 ? null : points;
  } catch (err) {
    if (!(err instanceof YouTubeApiError)) {
      throw err;
    }
    log.warn(`시청 지속을 불러오지 못했습니다: ${err.message}`);
    return null;
  }
}

function fresh(row: EpisodeRow): boolean {
  return row.performance !== null && Date.now() - row.performance.readAt < FRESH_MS;
}

export function performanceView(row: EpisodeRow): PerformanceView | null {
  if (row.performance === null) {
    return null;
  }
  // 업로드한 뒤 영상을 다시 만들었으면 지금 길이와 챕터는 그 영상의 것이 아니다
  const same = row.status === 'UPLOADED';
  const videoSec = same ? row.videoSec : null;
  const chapters = same && row.ownFile === null ? (row.chapters ?? []) : [];
  return { ...row.performance, videoSec, drops: retentionDrops(row.performance.retention ?? [], videoSec, chapters) };
}
