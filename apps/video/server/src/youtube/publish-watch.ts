import { log } from '@forgestead/agent-core/log.ts';

import type { EpisodeRow } from '../db/schema.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import type { YouTubeService } from './youtube-service.ts';

const MINUTE = 60_000;
export const WATCH_EVERY_MS = MINUTE;
/** 예약한 시각이 이만큼 지나도 비공개면 공개되지 않은 것으로 보고, 사람이 공개하도록 예약 기록을 지운다. */
export const GIVE_UP_MS = 30 * MINUTE;
/** 유튜브를 읽지 못하면 이만큼 쉬었다 다시 묻는다. */
const RETRY_MS = 10 * MINUTE;

export interface PublishWatchDeps {
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
}

/** 예약한 시각이 지난 영상이 정말 공개됐는지 유튜브에 묻고 기록을 맞춘다. 공개는 유튜브가 하고, 여기서는 읽기만 한다. */
export class PublishWatch {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private notBefore = 0;

  constructor(private readonly deps: PublishWatchDeps) {}

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), WATCH_EVERY_MS);
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now = Date.now()): Promise<void> {
    const { episodes, youtube } = this.deps;
    const due = this.due(now);
    if (this.running || due.length === 0 || now < this.notBefore || !youtube.connected()) {
      return;
    }
    this.running = true;
    try {
      const stats = await youtube.stats(due, (id, to) => episodes.publicationChanged(id, to), new Date(now));
      for (const row of this.due(now - GIVE_UP_MS)) {
        // 방금 물어본 것만: 그사이 예약을 바꿨으면 due 에 없다
        if (stats.some((s) => s.episodeId === row.id)) {
          episodes.publicationChanged(row.id, { privacy: row.youtubePrivacy ?? 'private', publishAt: null });
        }
      }
    } catch (err) {
      this.notBefore = now + RETRY_MS;
      log.warn(`예약한 영상이 공개됐는지 확인하지 못했습니다: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
  }

  private due(now: number): EpisodeRow[] {
    return this.deps.episodes.uploadedList().filter((r) => r.publishAt !== null && r.publishAt.getTime() <= now);
  }
}
