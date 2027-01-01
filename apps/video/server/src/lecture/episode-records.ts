import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm';

import type { Privacy } from '../api/lecture.ts';
import type { EpisodePerformance } from '../api/performance.ts';
import type { VideoDatabase } from '../db/open.ts';
import { episode, type EpisodeRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { TransitionError } from '../stage/machine.ts';
import { episodeName } from './episode-view.ts';

/** 유튜브 영상의 공개 상태. */
export interface Publication {
  readonly privacy: Privacy;
  readonly publishAt: Date | null;
}

export interface ShortUpload {
  readonly videoId: string | null;
  readonly error: string | null;
}

/** 재생목록의 차례: 묶음 순서대로, 묶음 안에서는 만든 순서대로. 묶음이 없는 영상은 맨 뒤다. */
export const PLAYLIST_ORDER = [sql`${episode.groupId} is null`, asc(episode.groupId), asc(episode.number)];

const NO_SHORT: ShortUpload = { videoId: null, error: null };

/** 편 기록의 읽기와 고치기. 고치면 화면에 알린다. 상태의 차례는 `EpisodeService` 가 정한다. */
export class EpisodeRecords {
  constructor(
    private readonly db: VideoDatabase['db'],
    private readonly records: RecordEvents,
  ) {}

  /** 재생목록의 차례대로. */
  list(projectId: number): EpisodeRow[] {
    return this.db
      .select()
      .from(episode)
      .where(eq(episode.projectId, projectId))
      .orderBy(...PLAYLIST_ORDER)
      .all();
  }

  /** 재생목록에서 몇째인가(1부터). */
  position(row: Pick<EpisodeRow, 'id' | 'projectId'>): number {
    const ids = this.db
      .select({ id: episode.id })
      .from(episode)
      .where(eq(episode.projectId, row.projectId))
      .orderBy(...PLAYLIST_ORDER)
      .all();
    return ids.findIndex((e) => e.id === row.id) + 1;
  }

  /** 유튜브에 업로드한 편 모두(새로 업로드한 것부터). */
  uploadedList(): EpisodeRow[] {
    return this.db.select().from(episode).where(isNotNull(episode.youtubeId)).orderBy(desc(episode.uploadedAt), desc(episode.id)).all();
  }

  get(id: number): EpisodeRow {
    const row = this.db.select().from(episode).where(eq(episode.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`영상을 찾을 수 없습니다(#${id}).`);
    }
    return row;
  }

  /** 올린 편: 공개 범위나 제목을 고칠 수 있는가. */
  uploadedRow(id: number): EpisodeRow & { youtubeId: string } {
    const row = this.get(id);
    if (row.youtubeId === null) {
      throw new TransitionError(`${episodeName(row)}은 아직 유튜브에 올리지 않았습니다.`);
    }
    return row as EpisodeRow & { youtubeId: string };
  }

  /** 올리기가 끝났다(비공개). `short` 는 함께 올린 쇼츠나 올리지 못한 이유다. */
  uploaded(id: number, videoId: string, thumbnailError: string | null, short: ShortUpload = NO_SHORT): void {
    this.update(this.get(id), {
      status: 'UPLOADED',
      youtubeId: videoId,
      youtubePrivacy: 'private',
      uploadedAt: new Date(),
      thumbnailError,
      publishAt: null,
      publishedAt: null,
      performance: null,
      error: null,
      shortYoutubeId: short.videoId,
      shortYoutubeError: short.error,
    });
  }

  /** 본편을 올린 뒤 쇼츠만 올렸다(또는 올리지 못했다). */
  shortUploaded(id: number, short: ShortUpload): void {
    const row = this.get(id);
    this.update(row, { status: 'UPLOADED', shortYoutubeId: short.videoId ?? row.shortYoutubeId, shortYoutubeError: short.error });
  }

  /** 쇼츠의 공개 범위를 본편에 맞췄다(또는 못 한 이유). */
  shortFollowed(id: number, error: string | null): void {
    this.update(this.get(id), { shortYoutubeError: error });
  }

  /** 유튜브에서 쇼츠만 내렸다. */
  shortRemoved(id: number): void {
    this.update(this.get(id), { shortYoutubeId: null, shortYoutubeError: null });
  }

  /** 쇼츠를 만드는 중인 편. */
  shortsMaking(): EpisodeRow[] {
    return this.db
      .select()
      .from(episode)
      .where(isNotNull(episode.short))
      .all()
      .filter((e) => e.short?.state === 'MAKING');
  }

  /** 유튜브의 공개 범위와 예약을 기록한다(여기서 바꿨거나 유튜브에서 바뀐 것을 읽었다). */
  publicationChanged(id: number, to: Publication): void {
    const row = this.get(id);
    const publishedAt = row.publishedAt ?? (row.youtubePrivacy === 'public' || to.privacy === 'public' ? new Date() : null);
    this.update(row, { youtubePrivacy: to.privacy, publishAt: to.publishAt, publishedAt });
  }

  /**
   * 유튜브에서 내렸다: 업로드 기록을 비워 업로드하기 전으로 돌린다. `videoId` 는 내린 영상이다(그사이 새로 올렸으면 그 기록은 둔다).
   */
  uploadRemoved(id: number, videoId: string): void {
    const row = this.get(id);
    if (row.youtubeId !== videoId) {
      return;
    }
    this.update(row, {
      status: row.status === 'UPLOADED' ? 'RENDERED' : row.status,
      youtubeId: null,
      youtubePrivacy: null,
      uploadedAt: null,
      thumbnailError: null,
      publishAt: null,
      publishedAt: null,
      performance: null,
      shortYoutubeId: null,
      shortYoutubeError: null,
    });
  }

  /** 유튜브에서 읽은 성과를 남긴다. */
  performanceRead(id: number, performance: EpisodePerformance): void {
    this.update(this.get(id), { performance });
  }

  /** 썸네일을 직접 넣었다: 후보 대신 그 그림을 쓴다. */
  ownImagePicked(id: number): void {
    const row = this.get(id);
    if (row.kit !== null) {
      this.update(row, { kit: { ...row.kit, thumbnail: null } });
    }
  }

  /** 썸네일을 다시 넣었다(또는 실패 이유). */
  thumbnailSet(id: number, error: string | null): void {
    this.update(this.get(id), { thumbnailError: error });
  }

  protected update(row: EpisodeRow, patch: Partial<Omit<EpisodeRow, 'id' | 'projectId'>>): void {
    this.db
      .update(episode)
      .set(patch)
      .where(and(eq(episode.id, row.id), eq(episode.projectId, row.projectId)))
      .run();
    this.records.publish({ projectId: row.projectId, what: 'episode', id: row.id });
  }
}
