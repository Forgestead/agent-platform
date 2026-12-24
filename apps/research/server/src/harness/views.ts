import {
  APPROVAL_KIND_LABELS,
  type ApprovalView,
  type BlindView,
  type ReportView,
  RUN_PURPOSE_LABELS,
  RUN_STATE_LABELS,
  runCheck,
  type RunState,
  type RunView,
  type Submission,
  TASK_STATE_NOTES,
  TASK_STEPS,
  taskProgress,
  type TaskView,
} from '../api/harness.ts';
import type { HarnessApprovalRow, HarnessBlindRow, HarnessReportRow, HarnessRunRow, HarnessTaskRow } from '../db/schema.ts';

/** 하네스 기록의 응답 모양. */
export function taskView(r: HarnessTaskRow): TaskView {
  const progress = taskProgress(r.state);
  return {
    id: r.id,
    projectId: r.projectId,
    role: r.role,
    title: r.title,
    goal: r.goal,
    claims: r.claims,
    acceptance: r.acceptance,
    state: r.state,
    stateLabel: progress.label,
    tone: progress.tone,
    step: progress.step,
    note: TASK_STATE_NOTES[r.state],
    branch: r.branch,
    iteration: r.iteration,
    submission: r.submission as Submission | null,
    prNumber: r.prNumber,
    prUrl: r.prUrl,
    error: r.error,
    approvalId: r.approvalId,
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime(),
  };
}

export function reportView(r: HarnessReportRow): ReportView {
  return {
    id: r.id,
    taskId: r.taskId,
    iteration: r.iteration,
    verdict: r.verdict,
    summary: r.summary,
    issues: r.issues,
    rechecks: r.rechecks,
    compared: r.compared ?? [],
    createdAt: r.createdAt.getTime(),
  };
}

export function blindView(r: HarnessBlindRow): BlindView {
  return {
    id: r.id,
    iteration: r.iteration,
    values: r.values,
    judgement: r.judgement,
    blocked: r.blocked,
    createdAt: r.createdAt.getTime(),
  };
}

export function approvalView(r: HarnessApprovalRow): ApprovalView {
  return {
    id: r.id,
    projectId: r.projectId,
    taskId: r.taskId,
    kind: r.kind,
    kindLabel: APPROVAL_KIND_LABELS[r.kind],
    title: r.title,
    reason: r.reason,
    proposal: r.proposal,
    state: r.state,
    comment: r.comment,
    createdAt: r.createdAt.getTime(),
    decidedAt: r.decidedAt?.getTime() ?? null,
  };
}

/** `task`: 이 실험을 돌린 작업(없으면 null). 검증 표시가 그 상태를 따른다. */
export function runView(r: HarnessRunRow, task: HarnessTaskRow | null): RunView {
  return {
    id: r.id,
    projectId: r.projectId,
    taskId: r.taskId,
    profile: r.profile,
    params: r.params,
    executor: r.executor,
    state: r.state as RunState,
    stateLabel: RUN_STATE_LABELS[r.state],
    check: runCheck(r.state, task?.state ?? null),
    purpose: r.purpose,
    purposeLabel: r.purpose === null ? null : RUN_PURPOSE_LABELS[r.purpose],
    criteria: r.criteria ?? [],
    taskTitle: task?.title ?? null,
    runDir: r.runDir,
    exitCode: r.exitCode,
    error: r.error,
    done: r.done,
    total: r.total,
    startedAt: r.startedAt.getTime(),
    endedAt: r.endedAt?.getTime() ?? null,
  };
}

/** 프롬프트에 싣는 작업 한 줄. 「검증 통과」가 PR 과 반영 둘이라 단계를 함께 적는다. */
export function taskLine(t: HarnessTaskRow): string {
  const { label, step } = taskProgress(t.state);
  const at = step === null ? label : `${label}, ${TASK_STEPS[step]} 단계`;
  return `- #${t.id} [${at}] ${t.role}: ${t.title.replace(/\s+/g, ' ')}${t.prUrl === null ? '' : ` (${t.prUrl})`}`;
}
