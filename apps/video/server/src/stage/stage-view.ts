import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';

import type { StageName } from '../api/stage-data.ts';
import type { QuestionView, StageView, VersionView } from '../api/types.ts';
import type { CheckService } from '../check/check-service.ts';
import type { QuestionRow, StageOutputRow } from '../db/schema.ts';
import { jobView, scopeOf, stageOf } from '../jobs/views.ts';
import { diffVersions } from './diff.ts';
import { decideApprove, decideFeedback, decideRun } from './machine.ts';
import { stageFileName } from './markdown.ts';
import type { StageService } from './stage-service.ts';

/** 단계 화면(기획·대본·장면)의 응답을 만든다. 승인·피드백·실행을 지금 못 하면 상태 기계가 내는 이유를 싣는다. */
export function stageView(stages: StageService, jobs: JobStore, checks: CheckService, projectId: number, stage: StageName): StageView {
  const rows = stages.versions(projectId, stage);
  const views = versionViews(rows, checks);
  const current = stages.current(projectId, stage);
  const snap = stages.snapshot(projectId);
  // 새 작업부터(core `list` 는 id 내림차순)
  const stageJobs = jobs
    .list({ scope: scopeOf(projectId), kinds: ['PLAN', 'SCRIPT', 'SCENES', 'REVISE'] })
    .filter((j) => stageOf(j) === stage);
  const active = stageJobs.filter((j) => j.status === 'QUEUED' || j.status === 'RUNNING').at(-1) ?? null;
  return {
    projectId,
    stage,
    versions: [...views].reverse(),
    currentId: current?.id ?? null,
    questions: stages
      .questions(projectId)
      .filter((q) => q.stage === stage)
      .sort((a, b) => Number(a.status === 'ANSWERED') - Number(b.status === 'ANSWERED') || a.id - b.id)
      .map(questionView),
    upstream: {
      plan: stage === 'PLAN' ? null : approvedView(stages, checks, projectId, 'PLAN'),
      script: stage === 'SCENES' ? approvedView(stages, checks, projectId, 'SCRIPT') : null,
    },
    actions: {
      approve: current === null ? '아직 버전이 없습니다.' : reason(() => decideApprove(snap, stage, current.id)),
      feedback: current === null ? '아직 버전이 없습니다.' : reason(() => decideFeedback(snap, stage, current.id)),
      run: reason(() => decideRun(snap, stage)),
    },
    activeJob: active === null ? null : jobView(active),
    lastJob: stageJobs[0] === undefined ? null : jobView(stageJobs[0]),
  };
}

/** 기획을 시작할 수 없으면 이유. */
export function planBlocked(stages: StageService, projectId: number): string | null {
  return reason(() => decideRun(stages.snapshot(projectId), 'PLAN'));
}

export function questionView(q: QuestionRow): QuestionView {
  return {
    id: q.id,
    stage: q.stage,
    text: q.text,
    why: q.why,
    answer: q.answer,
    status: q.status,
    jobId: q.jobId,
    createdAt: q.createdAt.getTime(),
    answeredAt: q.answeredAt?.getTime() ?? null,
  };
}

/** 판들(낮은 판부터)을 바로 앞 판과의 비교와 함께. */
function versionViews(rows: readonly StageOutputRow[], checks: CheckService): VersionView[] {
  return rows.map((row, i) => {
    const before = i === 0 ? null : rows[i - 1]!;
    return {
      id: row.id,
      stage: row.stage,
      version: row.version,
      status: row.status,
      data: row.data,
      feedback: row.feedback,
      jobId: row.jobId,
      createdAt: row.createdAt.getTime(),
      diff: diffVersions(row.stage, before?.data ?? null, row.data, before?.version ?? null),
      check: row.stage === 'SCRIPT' ? checks.ofVersion(row.id) : null,
      markdownPath: `outputs/${stageFileName(row.stage, row.version)}`,
    };
  });
}

function approvedView(stages: StageService, checks: CheckService, projectId: number, stage: StageName): VersionView | null {
  const approved = stages.approved(projectId, stage);
  return approved === null ? null : (versionViews(stages.versions(projectId, stage), checks).find((v) => v.id === approved.id) ?? null);
}

function reason(check: () => unknown): string | null {
  try {
    check();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
