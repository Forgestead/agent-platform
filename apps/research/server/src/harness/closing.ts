import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { CLOSE_LABELS, CLOSE_REASONS, type CloseReason } from '../api/research.ts';
import { ConflictError } from '../errors.ts';
import type { JobService } from '../jobs/job-service.ts';
import type { PaperService } from '../paper/paper-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { RebuttalService } from '../rebuttal/rebuttal-service.ts';
import type { LiteratureRunService } from '../reference/literature-run.ts';
import type { SetupReviewer } from '../setup/setup-review.ts';
import type { SubmissionService } from '../submission/submission-service.ts';
import type { HarnessService } from './harness-service.ts';
import type { RunService } from './runs.ts';
import type { HarnessStore } from './store.ts';

const NOTE_MAX = 500;

interface ClosingDeps {
  readonly projects: ProjectService;
  readonly store: HarnessStore;
  readonly harness: HarnessService;
  readonly paper: PaperService;
  readonly submission: SubmissionService;
  readonly rebuttal: RebuttalService;
  readonly setupReview: SetupReviewer;
  readonly runs: RunService;
  readonly jobs: JobService;
  readonly literature: LiteratureRunService;
}

/**
 * 연구 닫기와 다시 열기. 투고했거나 그만둔 연구는 기록을 그대로 두고 읽을 수만 있게 한다(지우는 것은 「등록 해제」다).
 * 닫음을 먼저 적고 도는 것을 멈춘다. 그래야 끊긴 작업이 취소나 실패로 적히지 않고 다시 열 때 이어진다.
 */
export class StudyClosing {
  readonly #d: ClosingDeps;

  constructor(deps: ClosingDeps) {
    this.#d = deps;
  }

  close(projectId: number, as: string, note: string): void {
    const { projects, store, runs, jobs, literature } = this.#d;
    if (projects.isClosed(projectId)) {
      throw new ConflictError('이미 닫은 연구입니다.');
    }
    if (!(CLOSE_REASONS as readonly string[]).includes(as)) {
      throw new InputError(`닫는 이유를 선택해 주세요: ${Object.values(CLOSE_LABELS).join(', ')}`);
    }
    const { auto } = store.settings(projectId);
    projects.setClosed(projectId, { as: as as CloseReason, note: note.trim().slice(0, NOTE_MAX), at: Date.now(), auto });
    store.updateSettings(projectId, { auto: 'PAUSED' });
    literature.stop(projectId);
    for (const run of store.activeRuns().filter((r) => r.projectId === projectId)) {
      runs.stop(run.id);
    }
    for (const job of jobs.active().filter((j) => j.scope === String(projectId))) {
      jobs.abort(job.id);
    }
  }

  /** 자동 진행을 켜 두었던 연구는 일시정지로 연다. 바로 일을 시작하지 않고 사람이 「재개」를 누른다. */
  reopen(projectId: number): void {
    const { projects, store, harness, paper, submission, rebuttal, setupReview } = this.#d;
    const { closed } = projects.get(projectId);
    if (closed === null) {
      throw new ConflictError('닫은 연구가 아닙니다.');
    }
    projects.setClosed(projectId, null);
    store.updateSettings(projectId, { auto: closed.auto === 'OFF' ? 'OFF' : 'PAUSED' });
    harness.resume(projectId);
    paper.recover(projectId);
    submission.recover(projectId);
    rebuttal.recover(projectId);
    setupReview.recover(projectId);
  }
}
