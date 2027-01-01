import type { Job, JobEventRow } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';

import { type JobKind, type StageName, STAGES } from '../api/stage-data.ts';
import type { JobEventView, JobStatusName, JobView } from '../api/types.ts';

/** 작업 줄의 묶음(`job.scope`)은 프로젝트 id 다. */
export function scopeOf(projectId: number): string {
  return String(projectId);
}

/** 작업이 다루는 단계(자료 분석이면 null). 대본의 내용 검증은 대본이다. 다시 하기는 입력(`StageJobInput.stage`)에 고치는 단계가 있다. */
export function stageOf(job: Job): StageName | null {
  if (job.kind === 'PLAN' || job.kind === 'SCRIPT' || job.kind === 'SCENES') {
    return job.kind;
  }
  if (job.kind === 'REVISE') {
    const stage = (job.input as { stage?: unknown } | null)?.stage;
    return (STAGES as readonly unknown[]).includes(stage) ? (stage as StageName) : null;
  }
  if (job.kind === 'CHECK' && (job.input as { versionId?: unknown } | null)?.versionId !== undefined) {
    return 'SCRIPT';
  }
  return null;
}

/** 작업이 다루는 영상. 영상 작업이 아니면 null. */
function episodeOf(job: Job): number | null {
  const id = (job.input as { episodeId?: unknown } | null)?.episodeId;
  return typeof id === 'number' ? id : null;
}

export function jobView(job: Job): JobView {
  return {
    id: job.id,
    projectId: Number(job.scope),
    kind: job.kind as JobKind,
    stage: stageOf(job),
    episodeId: episodeOf(job),
    title: job.title,
    status: job.status as JobStatusName,
    error: job.error,
    result: job.result ?? null,
    createdAt: job.createdAt.getTime(),
    startedAt: job.startedAt?.getTime() ?? null,
    finishedAt: job.finishedAt?.getTime() ?? null,
    tokens: {
      input: job.inputTokens,
      output: job.outputTokens,
      cacheRead: job.cacheReadTokens,
      cacheCreate: job.cacheCreateTokens,
    },
    costUsd: job.costUsd,
  };
}

export function eventView(row: JobEventRow): JobEventView {
  return {
    id: row.id,
    jobId: row.jobId,
    at: row.at.getTime(),
    kind: row.kind,
    message: row.message,
    detail: row.detail,
    toolUseId: row.toolUseId,
  };
}

/** 프로젝트의 줄에 있거나 도는 작업(먼저 넣은 것부터). */
export function activeJobsOf(jobs: JobStore, projectId: number): Job[] {
  return jobs.list({ scope: scopeOf(projectId), statuses: ['QUEUED', 'RUNNING'] }).reverse();
}
