import { isFinished, type Job } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { and, desc, eq, isNotNull } from 'drizzle-orm';

import type { CheckFinding, CheckView } from '../api/check.ts';
import type { JobKind } from '../api/stage-data.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { VideoDatabase } from '../db/open.ts';
import { contentCheck, type ContentCheckRow, type StageOutputRow } from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { TransitionError } from '../stage/machine.ts';
import { visualItems } from './check-text.ts';

type CheckTarget = { readonly versionId: number } | { readonly episodeId: number; readonly auto: boolean };

/** 검증 작업의 입력: 결과를 남길 기록과, 대본 버전이나 편 하나. */
export type CheckJobInput = CheckTarget & { readonly checkId: number };

export interface CheckDeps {
  readonly db: VideoDatabase['db'];
  readonly records: RecordEvents;
  readonly submit: (kind: JobKind, scope: string, title: string, input: unknown) => Job;
  readonly abortJob: (id: number) => boolean;
}

type Target = { readonly versionId: number } | { readonly episodeId: number };

/**
 * 내용 검증의 기록. 대상(대본 버전, 편)마다 지금 내용에 대한 것 하나만 둔다: 편의 내용이 바뀌면 지우고(`dropEpisode`),
 * 다시 검증하면 바꾼다. 검증이 끝난 뒤의 진행(영상 생성, 고쳐 쓰기)은 `EpisodeService.afterCheck` 가 정한다.
 */
export class CheckService {
  constructor(private readonly deps: CheckDeps) {}

  ofVersion(versionId: number): CheckView | null {
    return view(this.find({ versionId }));
  }

  ofEpisode(episodeId: number): CheckView | null {
    return view(this.find({ episodeId }));
  }

  /** 검증 기록 하나. 그사이 내용이 바뀌어 지워졌으면 null. */
  row(checkId: number): ContentCheckRow | null {
    return this.deps.db.select().from(contentCheck).where(eq(contentCheck.id, checkId)).get() ?? null;
  }

  startScript(version: StageOutputRow): Job {
    const target = { versionId: version.id };
    return this.start(version.projectId, target, `내용 검증: 대본 v${version.version}`, target, []);
  }

  /** `auto` 는 `EpisodeService.afterCheck` 가 본다(지적을 저절로 반영해도 되는가). */
  startEpisode(projectId: number, episodeId: number, title: string, auto: boolean, fixed: readonly CheckFinding[]): Job {
    return this.start(projectId, { episodeId }, title, { episodeId, auto }, fixed);
  }

  private start(projectId: number, target: Target, title: string, input: CheckTarget, fixed: readonly CheckFinding[]): Job {
    const before = this.find(target);
    if (before?.status === 'RUNNING') {
      throw new TransitionError('내용 검증이 이미 실행 중입니다.');
    }
    if (before !== null) {
      this.remove(before);
    }
    // 줄이 비어 있으면 작업이 넣는 즉시 돈다: 기록을 먼저 만든다
    const { id } = this.deps.db
      .insert(contentCheck)
      .values({ projectId, ...target, status: 'RUNNING', findings: [], fixed: [...fixed] })
      .returning()
      .get();
    const job = this.deps.submit('CHECK', String(projectId), title, { ...input, checkId: id } satisfies CheckJobInput);
    this.deps.db.update(contentCheck).set({ jobId: job.id }).where(eq(contentCheck.id, id)).run();
    this.changed(projectId, target);
    return job;
  }

  /** 맞춤 도구 `save_check`. 같은 작업이 다시 부르면 바꾼다. */
  save(checkId: number, summary: string, findings: readonly CheckFinding[]): void {
    const row = this.row(checkId);
    if (row === null) {
      throw new TransitionError('그사이 내용이 바뀌어 이 검증은 저장하지 않습니다. 짧게 답하고 끝내세요.');
    }
    this.update(row, { summary, findings: [...findings], status: findings.length === 0 ? 'PASSED' : 'FOUND', error: null });
  }

  /** 검증 작업이 결과 없이 끝났다(실패, 중단). */
  finishFromJob(job: Job): void {
    const row = job.kind === 'CHECK' ? this.row((job.input as CheckJobInput).checkId) : null;
    if (row?.status === 'RUNNING') {
      const error = job.status === 'ABORTED' ? '멈췄습니다.' : (job.error ?? '검증 결과를 남기지 않고 끝났습니다.');
      this.update(row, { status: 'FAILED', error });
    }
  }

  /** 다시 띄웠을 때: 앞 프로세스에서 끊긴 작업의 검증을 실패로 맞춘다. */
  recover(jobs: JobStore): void {
    for (const row of this.deps.db.select().from(contentCheck).where(eq(contentCheck.status, 'RUNNING')).all()) {
      const job = row.jobId === null ? null : jobs.find(row.jobId);
      if (job !== null && isFinished(job.status)) {
        this.finishFromJob(job);
      }
    }
  }

  /** 편을 다시 저장했다. 글이 그대로고 자리나 샷만 바뀌었으면 끝난 검증을 남긴다. */
  saved(episodeId: number, before: EpisodeVisual | null, after: EpisodeVisual): void {
    const status = this.find({ episodeId })?.status;
    if (before === null || (status !== 'PASSED' && status !== 'FOUND') || !Bun.deepEquals(visualItems(before), visualItems(after))) {
      this.dropEpisode(episodeId);
    }
  }

  /** 편의 내용이 바뀌었다: 옛 내용의 검증을 지우고, 돌고 있으면 멈춘다. */
  dropEpisode(episodeId: number): void {
    const row = this.find({ episodeId });
    if (row !== null) {
      this.drop(row);
    }
  }

  /** 대본을 고치기 시작했다: 앞 버전의 검증이 돌고 있으면 멈춘다(끝난 것은 그 버전의 기록으로 남긴다). */
  stopScripts(projectId: number): void {
    const running = this.deps.db
      .select()
      .from(contentCheck)
      .where(and(eq(contentCheck.projectId, projectId), eq(contentCheck.status, 'RUNNING'), isNotNull(contentCheck.versionId)))
      .all();
    for (const row of running) {
      this.drop(row);
    }
  }

  private drop(row: ContentCheckRow): void {
    this.remove(row);
    if (row.status === 'RUNNING' && row.jobId !== null) {
      this.deps.abortJob(row.jobId);
    }
  }

  private find(target: Target): ContentCheckRow | null {
    const where = 'versionId' in target ? eq(contentCheck.versionId, target.versionId) : eq(contentCheck.episodeId, target.episodeId);
    return this.deps.db.select().from(contentCheck).where(where).orderBy(desc(contentCheck.id)).get() ?? null;
  }

  private remove(row: ContentCheckRow): void {
    this.deps.db.delete(contentCheck).where(eq(contentCheck.id, row.id)).run();
    this.changed(row.projectId, row);
  }

  private update(row: ContentCheckRow, patch: Partial<Pick<ContentCheckRow, 'status' | 'summary' | 'findings' | 'error'>>): void {
    this.deps.db.update(contentCheck).set(patch).where(eq(contentCheck.id, row.id)).run();
    this.changed(row.projectId, row);
  }

  private changed(projectId: number, target: { readonly versionId?: number | null; readonly episodeId?: number | null }): void {
    const version = target.versionId ?? null;
    this.deps.records.publish(
      version === null
        ? { projectId, what: 'episode', ...(target.episodeId == null ? {} : { id: target.episodeId }) }
        : { projectId, what: 'stage', stage: 'SCRIPT', id: version },
    );
  }
}

/** 고른 지적(차례 번호, 0부터). 그사이 검증이 바뀌어 맞지 않으면 409. */
export function pickFindings(check: CheckView | null, picked: readonly number[]): CheckFinding[] {
  const found = picked.flatMap((i) => check?.findings[i] ?? []);
  if (check?.status !== 'FOUND' || found.length === 0 || found.length !== picked.length) {
    throw new TransitionError('반영할 지적이 없습니다. 화면을 새로고침한 뒤 다시 선택하세요.');
  }
  return found;
}

function view(row: ContentCheckRow | null): CheckView | null {
  return row === null
    ? null
    : {
        id: row.id,
        jobId: row.jobId,
        status: row.status,
        summary: row.summary,
        findings: row.findings,
        fixed: row.fixed,
        error: row.error,
        createdAt: row.createdAt.getTime(),
      };
}
