import { createHash } from 'node:crypto';

import { isFinished, type Job } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { desc, eq } from 'drizzle-orm';

import { REVIEW_FIXES_MAX, type ReviewFinding, type ReviewOpinion, type ReviewStatus, type ReviewView } from '../api/review.ts';
import type { JobKind } from '../api/stage-data.ts';
import type { EpisodeVisual, VisualScene } from '../api/visual.ts';
import type { VideoDatabase } from '../db/open.ts';
import { videoReview, type VideoReviewRow } from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { TransitionError } from '../stage/machine.ts';

/**
 * 검증이 끝난 뒤의 길.
 * - `auto`: 저절로 이어진 검증. 지적을 반영하고, 끝나면 영상을 만든다(대본 승인을 켰으면 기다린다).
 * - `approved`: 사람이 영상을 만들라고 했다. `auto` 와 같되 승인을 다시 묻지 않는다.
 * - `chat`: 채팅이 고친 화면. 사람이 말한 대로 고친 것이라 지적을 저절로 반영하지 않는다.
 * - `manual`: 사람이 검증만 시작했다. 지적이 있으면 사람이 정한다.
 */
export type ReviewMode = 'auto' | 'approved' | 'chat' | 'manual';

/** 영상 검증 작업의 입력. */
export interface ReviewJobInput {
  readonly episodeId: number;
  readonly reviewId: number;
  readonly mode: ReviewMode;
  readonly auto?: true;
}

export interface ReviewDeps {
  readonly db: VideoDatabase['db'];
  readonly records: RecordEvents;
  readonly submit: (kind: JobKind, scope: string, title: string, input: unknown) => Job;
  readonly abortJob: (id: number) => boolean;
}

export interface ReviewResult {
  readonly summary: string;
  readonly findings: readonly ReviewFinding[];
  readonly opinions: readonly ReviewOpinion[];
}

/** 장면의 해시. 같으면 앞 검증에서 본 장면이다. */
export function sceneKey(scene: VisualScene): string {
  return createHash('sha256').update(JSON.stringify(scene)).digest('hex').slice(0, 16);
}

/** 영상 검증의 기록. 끝난 뒤의 진행(고쳐 쓰기, 영상 생성)은 `EpisodeChecks.afterReview` 가 정한다. */
export class ReviewService {
  constructor(private readonly deps: ReviewDeps) {}

  /** 지금 화면의 검증. 화면이 바뀐 뒤면 null. */
  ofEpisode(episodeId: number): ReviewView | null {
    const row = this.find(episodeId);
    return row === null || row.status === 'STALE'
      ? null
      : {
          id: row.id,
          jobId: row.jobId,
          status: row.status,
          summary: row.summary,
          findings: row.findings,
          opinions: row.opinions,
          fixed: row.fixed,
          error: row.error,
          createdAt: row.createdAt.getTime(),
        };
  }

  /** 저절로 더 반영할 수 있는가. */
  canFix(episodeId: number): boolean {
    return (this.find(episodeId)?.fixes ?? 0) < REVIEW_FIXES_MAX;
  }

  /** 도는 검증 하나. 그사이 화면이 바뀌었으면 null. */
  running(reviewId: number): VideoReviewRow | null {
    const row = this.deps.db.select().from(videoReview).where(eq(videoReview.id, reviewId)).get();
    return row?.status === 'RUNNING' ? row : null;
  }

  start(projectId: number, episodeId: number, title: string, mode: ReviewMode): Job {
    const before = this.find(episodeId);
    if (before?.status === 'RUNNING') {
      throw new TransitionError('영상 검증이 이미 실행 중입니다.');
    }
    const chained = before?.status === 'FIXING';
    if (before !== null) {
      this.deps.db.delete(videoReview).where(eq(videoReview.id, before.id)).run();
    }
    // 줄이 비어 있으면 작업이 넣는 즉시 돈다: 기록을 먼저 만든다
    const { id } = this.deps.db
      .insert(videoReview)
      .values({
        projectId,
        episodeId,
        status: 'RUNNING',
        // 사람이 다시 검증하면 모든 장면을 새로 본다
        clean: mode === 'manual' ? [] : (before?.clean ?? []),
        ...(chained ? { fixed: before.fixed, fixes: before.fixes } : {}),
      })
      .returning()
      .get();
    const input: ReviewJobInput = { episodeId, reviewId: id, mode, ...(mode === 'auto' || mode === 'chat' ? { auto: true } : {}) };
    const job = this.deps.submit('REVIEW', String(projectId), title, input);
    this.deps.db.update(videoReview).set({ jobId: job.id }).where(eq(videoReview.id, id)).run();
    this.changed(projectId, episodeId);
    return job;
  }

  /** 결과를 남긴다. 지적이 없는 장면은 다음 검증에서 다시 보지 않는다. */
  save(reviewId: number, visual: EpisodeVisual, result: ReviewResult): void {
    const row = this.running(reviewId);
    if (row === null) {
      throw new TransitionError('그사이 화면이 바뀌어 이 검증은 저장하지 않습니다. 짧게 답하고 끝내세요.');
    }
    const bad = new Set(result.findings.map((f) => f.scene));
    const clean = visual.scenes.filter((s) => !bad.has(s.id)).map(sceneKey);
    this.update(row, { ...result, clean, status: result.findings.length === 0 ? 'PASSED' : 'FOUND', error: null });
  }

  /** 지적을 반영해 다시 쓰기 시작했다. 사람이 고른 반영 뒤에는 저절로 더 고치지 않는다. */
  fixing(episodeId: number, picked: readonly ReviewFinding[], auto: boolean): void {
    const row = this.find(episodeId);
    if (row !== null) {
      this.update(row, { status: 'FIXING', fixed: [...row.fixed, ...picked], fixes: auto ? row.fixes + 1 : REVIEW_FIXES_MAX });
    }
  }

  /** 반영하지 못하고 끝났다: 지적이 그대로 남는다. */
  notFixed(episodeId: number, picked: number): void {
    const row = this.find(episodeId);
    if (row?.status === 'FIXING') {
      this.update(row, { status: 'FOUND', fixed: row.fixed.slice(0, row.fixed.length - picked) });
    }
  }

  /** 남은 지적을 사람이 그대로 두기로 했다. */
  accept(episodeId: number): void {
    const row = this.find(episodeId);
    if (row === null || (row.status !== 'FOUND' && row.status !== 'FAILED')) {
      throw new TransitionError('확인할 영상 검증 결과가 없습니다. 화면을 새로고침하세요.');
    }
    this.update(row, { status: 'ACCEPTED' });
  }

  /** 새 화면이 저장됐다. 지적을 반영한 것이면 이어서 검증하므로 그대로 둔다. */
  saved(episodeId: number): void {
    if (this.find(episodeId)?.status !== 'FIXING') {
      this.stale(episodeId);
    }
  }

  /** 화면이 바뀌었다: 옛 결과를 거두고, 돌고 있으면 멈춘다. */
  stale(episodeId: number): void {
    const row = this.find(episodeId);
    if (row === null || row.status === 'STALE') {
      return;
    }
    this.update(row, { status: 'STALE' });
    if (row.status === 'RUNNING' && row.jobId !== null) {
      this.deps.abortJob(row.jobId);
    }
  }

  /** 검증 작업이 결과 없이 끝났다(실패, 중단). */
  finishFromJob(job: Job): void {
    const row = job.kind === 'REVIEW' ? this.running((job.input as ReviewJobInput).reviewId) : null;
    if (row !== null) {
      const error = job.status === 'ABORTED' ? '멈췄습니다.' : (job.error ?? '검증 결과를 남기지 않고 끝났습니다.');
      this.update(row, { status: 'FAILED', error });
    }
  }

  /** 다시 띄웠을 때: 앞 프로세스에서 끊긴 작업의 검증을 실패로 맞춘다. */
  recover(jobs: JobStore): void {
    for (const row of this.deps.db.select().from(videoReview).where(eq(videoReview.status, 'RUNNING')).all()) {
      const job = row.jobId === null ? null : jobs.find(row.jobId);
      if (job !== null && isFinished(job.status)) {
        this.finishFromJob(job);
      }
    }
  }

  private find(episodeId: number): VideoReviewRow | null {
    return this.deps.db.select().from(videoReview).where(eq(videoReview.episodeId, episodeId)).orderBy(desc(videoReview.id)).get() ?? null;
  }

  private update(row: VideoReviewRow, patch: Partial<Omit<VideoReviewRow, 'id' | 'projectId' | 'episodeId'>>): void {
    this.deps.db.update(videoReview).set(patch).where(eq(videoReview.id, row.id)).run();
    this.changed(row.projectId, row.episodeId);
  }

  private changed(projectId: number, id: number): void {
    this.deps.records.publish({ projectId, what: 'episode', id });
  }
}

/** 화면에 내는 상태. 화면이 바뀌어 거둔 결과는 없는 것이다. */
export function shownStatus(status: VideoReviewRow['status'] | null): ReviewStatus | null {
  return status === 'STALE' ? null : status;
}
