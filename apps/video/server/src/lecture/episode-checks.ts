import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import type { CheckFinding } from '../api/check.ts';
import { fixable, type ReviewFinding, reviewWaits } from '../api/review.ts';
import type { JobKind } from '../api/stage-data.ts';
import { type CheckService, pickFindings } from '../check/check-service.ts';
import type { VideoDatabase } from '../db/open.ts';
import type { EpisodeRow } from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { ReviewMode, ReviewService } from '../review/review-service.ts';
import { TransitionError } from '../stage/machine.ts';
import { EpisodeRecords } from './episode-records.ts';

export interface EpisodeCheckDeps {
  readonly db: VideoDatabase['db'];
  readonly projects: ProjectService;
  readonly checks: CheckService;
  readonly reviews: ReviewService;
  readonly records: RecordEvents;
  readonly submit: (kind: JobKind, scope: string, title: string, input: unknown) => Job;
}

export interface WriteOptions {
  readonly topicsJobId?: number | null;
  /** 반영할 내용 검증의 지적. */
  readonly fix?: readonly CheckFinding[];
  /** 반영할 영상 검증의 지적. */
  readonly repair?: readonly ReviewFinding[];
  /** 사람이 영상을 만들라고 한 뒤다. */
  readonly approved?: boolean;
  readonly auto?: boolean;
}

/** 작업 제목: `2편 유튜브 업로드: 제목`, 대본으로 만든 영상이면 `유튜브 업로드: 제목`. */
export function jobTitle(row: EpisodeRow, what: string): string {
  return `${row.source === 'SCRIPT' ? '' : `${row.number}편 `}${what}: ${row.title}`;
}

/** 편의 두 검증과 그 뒤의 진행: 대본 -> 내용 검증(노트로 쓴 편) -> 영상 검증 -> 영상 생성. 지적은 정한 횟수만 저절로 반영한다. */
export abstract class EpisodeChecks extends EpisodeRecords {
  constructor(protected readonly deps: EpisodeCheckDeps) {
    super(deps.db, deps.records);
  }

  abstract write(id: number, options?: WriteOptions): Job;
  abstract render(id: number, auto?: boolean): Job;
  protected abstract assertNotBusy(row: EpisodeRow): void;

  /**
   * 대본, 화면 작업이 끝났다. 노트로 쓴 대본은 먼저 내용을 검증한다(설정). 영상 검증의 지적을 반영하며 자리나 샷만 바꿨으면 앞의 검증이 남아 있어 건너뛴다
   * (`CheckService.saved`). 승인한 대본으로 만드는 영상은 대본 단계에서 검증한다.
   */
  afterWrite(id: number, { fix = [], repair = [], approved = false }: Pick<WriteOptions, 'fix' | 'repair' | 'approved'> = {}): void {
    const row = this.get(id);
    const checked = repair.length > 0 && this.deps.checks.ofEpisode(id) !== null;
    if (row.source === 'NOTES' && this.deps.projects.get(row.projectId).checkContent && !checked) {
      this.startCheck(row, true, fix);
    } else {
      this.next(id, approved ? 'approved' : 'auto');
    }
  }

  /** 사람이 내용 검증을 시작한다. */
  check(id: number): Job {
    const row = this.get(id);
    if (row.visual === null || row.ownFile !== null || row.source !== 'NOTES') {
      throw new TransitionError(row.source === 'NOTES' ? '검증할 대본이 없습니다.' : '대본의 검증은 대본 단계에서 합니다.');
    }
    this.assertNotBusy(row);
    return this.startCheck(row, false, []);
  }

  /** 영상이 아직 없으면 검증이 끝날 때까지 영상을 만들지 않는다. 있으면 영상은 그대로 두고 검증만 한다. */
  private startCheck(row: EpisodeRow, auto: boolean, fixed: readonly CheckFinding[]): Job {
    const job = this.deps.checks.startEpisode(row.projectId, row.id, jobTitle(row, '내용 검증'), auto, fixed);
    if (row.videoSec === null) {
      this.update(row, { status: 'CHECKING', jobId: job.id, error: null });
    }
    return job;
  }

  /**
   * 내용 검증이 끝났다. 지적이 없으면 다음으로 간다. 처음 나온 지적은 한 번만 저절로 반영해 다시 쓰고, 그 뒤에도 남은 지적과
   * 사람이 시작한 검증의 지적은 사람이 정한다.
   */
  afterCheck(id: number, jobId: number, auto: boolean): void {
    const row = this.get(id);
    if (row.status !== 'CHECKING' || row.jobId !== jobId) {
      return;
    }
    this.update(row, { status: 'WRITTEN' });
    const check = this.deps.checks.ofEpisode(id);
    if (check?.status === 'PASSED') {
      this.next(id, 'auto');
    } else if (check?.status === 'FOUND' && auto && check.fixed.length === 0) {
      this.write(id, { fix: check.findings, auto: true });
    } else {
      // 사람이 정한 뒤 화면을 처음부터 본다
      this.deps.reviews.stale(id);
    }
  }

  /** 사람이 고른 지적을 반영해 다시 쓴다(`picked` 는 지적의 차례 번호, 0부터). */
  fix(id: number, picked: readonly number[]): Job {
    return this.write(id, { fix: pickFindings(this.deps.checks.ofEpisode(id), picked) });
  }

  /** 사람이 영상을 만들라고 했다(대본 승인, 다시 만들기). 아직 보지 않은 화면이면 영상 검증부터 한다. */
  make(id: number): Job {
    const row = this.get(id);
    if (row.visual === null || !this.unseen(row)) {
      const job = this.render(id);
      if (reviewWaits(this.deps.reviews.ofEpisode(id)?.status ?? null)) {
        // 결과를 보고도 만들라고 했다: 다시 묻지 않는다
        this.deps.reviews.accept(id);
      }
      return job;
    }
    this.assertNotBusy(row);
    return this.startReview(row, 'approved');
  }

  /** 사람이 영상 검증을 시작한다. */
  review(id: number): Job {
    const row = this.get(id);
    if (row.visual === null || row.ownFile !== null) {
      throw new TransitionError('검증할 화면이 없습니다.');
    }
    this.assertNotBusy(row);
    return this.startReview(row, 'manual');
  }

  /** 다음으로: 영상 검증(설정), 아니면 영상 생성. */
  protected next(id: number, mode: Exclude<ReviewMode, 'manual'>): void {
    const row = this.get(id);
    if (row.visual !== null && this.unseen(row)) {
      this.startReview(row, mode);
    } else {
      this.renderNext(id, mode === 'approved');
    }
  }

  private unseen(row: EpisodeRow): boolean {
    const status = this.deps.reviews.ofEpisode(row.id)?.status;
    return this.deps.projects.get(row.projectId).checkVideo && (status === undefined || status === 'FIXING');
  }

  private startReview(row: EpisodeRow, mode: ReviewMode): Job {
    const job = this.deps.reviews.start(row.projectId, row.id, jobTitle(row, '영상 검증'), mode);
    if (row.videoSec === null || mode !== 'manual') {
      this.update(row, { status: 'REVIEWING', jobId: job.id, error: null });
    }
    return job;
  }

  /**
   * 영상 검증이 끝났다. 지적을 두 번까지 저절로 반영하고 다시 본다. 그래도 남으면 영상은 만들되 저절로 업로드하지 않고
   * 사람에게 알린다(`uploadable`). 사람이 시작한 검증의 지적은 사람이 정한다.
   */
  afterReview(id: number, jobId: number, mode: ReviewMode): void {
    const row = this.get(id);
    if (row.status !== 'REVIEWING' || row.jobId !== jobId) {
      return;
    }
    this.update(row, { status: settled(row) });
    const review = this.deps.reviews.ofEpisode(id);
    const todo = review?.status === 'FOUND' ? review.findings.filter(fixable) : [];
    if (mode === 'manual' && review?.status === 'FOUND') {
      return;
    }
    if (todo.length > 0 && (mode === 'auto' || mode === 'approved') && this.deps.reviews.canFix(id)) {
      this.write(id, { repair: todo, auto: true, approved: mode === 'approved' });
    } else {
      this.renderNext(id, mode === 'approved');
    }
  }

  /** 사람이 고른 영상 검증의 지적을 반영한다. */
  fixReview(id: number, picked: readonly number[]): Job {
    const review = this.deps.reviews.ofEpisode(id);
    const found = picked.flatMap((i) => review?.findings[i] ?? []);
    if (review?.status !== 'FOUND' || found.length !== picked.length || !found.every(fixable)) {
      throw new TransitionError('반영할 지적이 없습니다. 화면을 새로고침한 뒤 다시 선택하세요.');
    }
    return this.write(id, { repair: found });
  }

  /** 남은 지적을 그대로 둔다. 영상이 있으면 미뤄 둔 자동 업로드를 하고, 없으면 영상을 만든다. */
  acceptReview(id: number): void {
    const row = this.get(id);
    this.assertNotBusy(row);
    this.deps.reviews.accept(id);
    if (row.videoSec === null) {
      this.renderNext(id, false);
    } else if (row.status === 'RENDERED' && row.ownFile === null) {
      this.autoUpload(row);
    }
  }

  protected abstract autoUpload(row: EpisodeRow): void;

  private renderNext(id: number, approved: boolean): void {
    const row = this.get(id);
    if ((approved || !this.deps.projects.get(row.projectId).approveScripts) && row.visual !== null) {
      this.render(id, true);
    }
  }
}

/** 작업이 결과 없이 끝났을 때 돌아갈 상태. */
export function settled(row: EpisodeRow): 'WRITTEN' | 'RENDERED' {
  return row.videoSec === null ? 'WRITTEN' : 'RENDERED';
}
