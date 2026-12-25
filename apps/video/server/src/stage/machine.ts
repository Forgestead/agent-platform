import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import {
  type AssetStatus,
  type JobKind,
  type OutputStatus,
  type Production,
  type ProjectStage,
  STAGE_LABELS,
  type StageName,
} from '../api/stage-data.ts';

/**
 * 단계 전이 상태 기계(설계 6.4). 판단만 하는 순수 함수들이고, 적용(DB 쓰기, 작업 접수)은 `stage-service.ts` 가 한다.
 *
 * - 판은 단계마다 쌓인다. 현재 판 = SUPERSEDED 가 아닌 가장 높은 판(단계마다 많아야 하나).
 * - 저장: 새 판 DRAFT, 그 단계의 앞 판 SUPERSEDED, 뒤 단계의 현재 판(DRAFT·APPROVED) STALE. 같은 작업의 두 번째 저장은 그 판을 고친다.
 * - 승인: 현재 판이 DRAFT 일 때만. 다음 단계 작업을 접수한다(장면 승인은 완료). 대본을 승인하면 「직접 촬영」일 때만 장면을
 *   만든다. 「AI 제작」의 영상 작업은 서비스가 넣고, 고르기 전이면 사람이 고를 때까지 기다린다.
 * - 피드백: 현재 판(DRAFT·APPROVED·STALE)에 남기고 다시 하기를 접수한다.
 * - 직접 고치기: 피드백을 받을 수 있는 현재 판을 사람이 고쳐 새 판(DRAFT, 작업 없음)으로 저장한다. 저장과 같이 앞 판은
 *   SUPERSEDED, 뒤 단계의 현재 판은 STALE 이 된다.
 * - 실행(기획 시작, 다시 만들기): 기획은 자료 분석이 모두 끝나야, 뒤 단계는 앞 단계가 승인돼야. 현재 판이 없거나 STALE 일 때만.
 * - 단계 작업(PLAN·SCRIPT·SCENES·REVISE)이 줄에 있거나 도는 동안에는 승인·피드백·실행을 받지 않는다.
 * - 프로젝트 설정(분류, 목표 길이)도 그동안에는 바꾸지 못한다(`decideSettings`).
 */

export class TransitionError extends InputError {}

export interface VersionRow {
  readonly id: number;
  readonly stage: StageName;
  readonly version: number;
  readonly status: OutputStatus;
  readonly jobId: number | null;
}

export interface MaterialRow {
  readonly id: number;
  readonly file: string;
  readonly status: AssetStatus;
}

export interface ActiveJob {
  readonly id: number;
  readonly kind: JobKind;
}

/** 프로젝트 하나의 지금 상태. */
export interface Snapshot {
  readonly versions: readonly VersionRow[];
  readonly materials: readonly MaterialRow[];
  /** 설명 수. */
  readonly briefs: number;
  /** 줄에 있거나 도는 이 프로젝트의 작업. */
  readonly activeJobs: readonly ActiveJob[];
  /** 제작 방식(`effectiveProduction`). */
  readonly production: Production | null;
}

export type SaveDecision =
  | { readonly kind: 'insert'; readonly version: number; readonly supersede: readonly number[]; readonly stale: readonly number[] }
  | { readonly kind: 'update'; readonly id: number };

export interface ApproveDecision {
  readonly approve: number;
  /** 접수할 다음 단계(장면이거나, 대본인데 직접 촬영이 아니면 null). */
  readonly next: StageName | null;
}

export interface FeedbackDecision {
  readonly versionId: number;
}

export const NEXT_STAGE: Readonly<Record<StageName, StageName | null>> = { PLAN: 'SCRIPT', SCRIPT: 'SCENES', SCENES: null };
export const PREV_STAGE: Readonly<Record<StageName, StageName | null>> = { PLAN: null, SCRIPT: 'PLAN', SCENES: 'SCRIPT' };

/** 단계 작업(사람 검토와 겹치면 안 되는 작업). 자료 분석은 아니다. */
export const STAGE_JOB_KINDS: ReadonlySet<JobKind> = new Set(['PLAN', 'SCRIPT', 'SCENES', 'REVISE']);

/** 뒤 단계들(가까운 것부터). */
export function downstream(stage: StageName): StageName[] {
  const out: StageName[] = [];
  for (let next = NEXT_STAGE[stage]; next !== null; next = NEXT_STAGE[next]) {
    out.push(next);
  }
  return out;
}

export function currentVersion(s: Snapshot, stage: StageName): VersionRow | null {
  let best: VersionRow | null = null;
  for (const row of s.versions) {
    if (row.stage === stage && row.status !== 'SUPERSEDED' && (best === null || row.version > best.version)) {
      best = row;
    }
  }
  return best;
}

export function decideSave(s: Snapshot, stage: StageName, jobId: number): SaveDecision {
  requireUpstreamApproved(s, stage, '저장할');
  const mine = s.versions.find((row) => row.stage === stage && row.jobId === jobId);
  if (mine !== undefined) {
    return { kind: 'update', id: mine.id };
  }
  return insertDecision(s, stage);
}

/** 새 판을 넣을 때: 다음 판 번호, 내려놓을 같은 단계 판, 낡게 할 뒤 단계 판. */
function insertDecision(s: Snapshot, stage: StageName): Extract<SaveDecision, { kind: 'insert' }> {
  const own = s.versions.filter((row) => row.stage === stage);
  const version = own.reduce((max, row) => Math.max(max, row.version), 0) + 1;
  const supersede = own.filter((row) => row.status !== 'SUPERSEDED').map((row) => row.id);
  const stale = downstream(stage)
    .map((next) => currentVersion(s, next))
    .filter((row): row is VersionRow => row !== null && (row.status === 'DRAFT' || row.status === 'APPROVED'))
    .map((row) => row.id);
  return { kind: 'insert', version, supersede, stale };
}

/**
 * 직접 고치기: 사람이 현재 판을 고쳐 새 판으로 저장한다. 피드백과 같은 조건(단계 작업이 없고, 현재 판이고, 앞 단계가
 * 승인됨)에서만 받고, 넣는 것은 저장과 같다(작업이 없으니 같은 작업의 판 고치기는 없다).
 */
export function decideEdit(s: Snapshot, stage: StageName, versionId: number): Extract<SaveDecision, { kind: 'insert' }> {
  decideFeedback(s, stage, versionId);
  return insertDecision(s, stage);
}

/**
 * 채팅의 부분 수정: 현재 판을 고쳐 저장한다. 직접 고치기와 같은 조건에서만 받는다. 같은 차례에 이미 저장했으면 그 판을
 * 고치는데(`decideSave`), 그사이 사람이 승인했거나 새 판이 나왔으면 받지 않는다(승인한 판을 몰래 바꾸지 않게).
 */
export function decideChatEdit(s: Snapshot, stage: StageName, jobId: number): void {
  const current = currentVersion(s, stage);
  if (current === null) {
    throw new TransitionError(`아직 ${STAGE_LABELS[stage]} 버전이 없습니다. 수정할 것이 없습니다.`);
  }
  decideFeedback(s, stage, current.id);
  const mine = s.versions.find((row) => row.stage === stage && row.jobId === jobId);
  if (mine !== undefined && (mine.id !== current.id || mine.status !== 'DRAFT')) {
    throw new TransitionError(
      `이 채팅이 저장한 ${STAGE_LABELS[stage]}(v${mine.version})을 그사이 사람이 승인했거나 수정했습니다. 더 수정하려면 새 메시지로 말해 달라고 하세요.`,
    );
  }
}

export function decideApprove(s: Snapshot, stage: StageName, versionId: number): ApproveDecision {
  requireIdle(s);
  const row = currentOf(s, stage, versionId);
  switch (row.status) {
    case 'APPROVED':
      throw new TransitionError(`이미 승인한 버전입니다(${STAGE_LABELS[stage]} v${row.version}).`);
    case 'STALE': {
      // 앞 단계가 승인 전이면 그 승인이 다음 할 일이다(승인하면 이 단계를 바로 새로 만든다). 승인됐으면 다시 만들기·피드백
      const prev = PREV_STAGE[stage];
      const head = `이전 단계에 새 버전이 저장되어 업데이트가 필요합니다(${STAGE_LABELS[stage]} v${row.version}).`;
      throw new TransitionError(
        prev !== null && currentVersion(s, prev)?.status !== 'APPROVED'
          ? `${head} ${STAGE_LABELS[prev]}의 새 버전을 승인하면 ${STAGE_LABELS[stage]}을 새로 만듭니다.`
          : `${head} 「다시 만들기」나 피드백으로 새 버전을 만드세요.`,
      );
    }
    default:
      break;
  }
  requireUpstreamApproved(s, stage, '승인할');
  return { approve: row.id, next: stage === 'SCRIPT' && s.production !== 'SHOOT' ? null : NEXT_STAGE[stage] };
}

export function decideFeedback(s: Snapshot, stage: StageName, versionId: number): FeedbackDecision {
  requireIdle(s);
  const row = currentOf(s, stage, versionId);
  requireUpstreamApproved(s, stage, '고칠');
  return { versionId: row.id };
}

export function decideRun(s: Snapshot, stage: StageName): void {
  requireIdle(s);
  if (stage === 'PLAN') {
    requireMaterialsDone(s);
  } else {
    requireUpstreamApproved(s, stage, '만들');
  }
  const current = currentVersion(s, stage);
  if (current !== null && current.status !== 'STALE') {
    throw new TransitionError(
      `${STAGE_LABELS[stage]}(v${current.version})이 이미 있습니다. 수정할 것은 검토 막대의 「피드백」으로 남기세요.`,
    );
  }
}

/**
 * 분류와 목표 길이 바꾸기. 단계 작업이 대기 중이거나 도는 동안에는 받지 않는다: 그 작업의 프롬프트와 저장 검사가
 * 시작할 때의 설정으로 돌기 때문이다. 자료 분석 작업은 막지 않는다.
 */
export function decideSettings(s: Snapshot): void {
  requireIdle(s);
}

/** 제작 방식을 고르지 않은 옛 프로젝트(0.26.0 앞)도 장면이 있거나 만드는 중이면 직접 촬영이다. */
export function effectiveProduction(chosen: Production | null, s: Pick<Snapshot, 'versions' | 'activeJobs'>): Production | null {
  const scenes = s.versions.some((v) => v.stage === 'SCENES') || s.activeJobs.some((j) => j.kind === 'SCENES');
  return chosen ?? (scenes ? 'SHOOT' : null);
}

export function projectStage(s: Snapshot): ProjectStage {
  const approved = (stage: StageName) => currentVersion(s, stage)?.status === 'APPROVED';
  if (approved('SCENES')) {
    return 'DONE';
  }
  if (approved('SCRIPT')) {
    return 'SCENES';
  }
  if (approved('PLAN')) {
    return 'SCRIPT';
  }
  const planning = s.versions.some((row) => row.stage === 'PLAN') || s.activeJobs.some((j) => STAGE_JOB_KINDS.has(j.kind));
  return planning ? 'PLAN' : 'MATERIAL';
}

/**
 * 단계 화면을 아직 열 수 없는 이유(먼저 할 일). 열 수 있으면 null. 이미 만든 판이 있거나 단계 작업이 돌면 늘 연다:
 * 앞 단계가 바뀌어도 만들어 둔 것을 볼 수 있어야 한다.
 */
export function stageLock(s: Snapshot, stage: StageName): string | null {
  if (currentVersion(s, stage) !== null) {
    return null;
  }
  const prev = PREV_STAGE[stage];
  if (prev !== null) {
    return currentVersion(s, prev)?.status === 'APPROVED' ? null : `${STAGE_LABELS[prev]}을 승인하면 열립니다.`;
  }
  if (s.activeJobs.some((j) => STAGE_JOB_KINDS.has(j.kind))) {
    return null;
  }
  if (s.materials.length === 0 && s.briefs === 0) {
    return '자료나 설명을 업로드하면 열립니다.';
  }
  if (s.materials.some((m) => m.status === 'NEW' || m.status === 'ANALYZING')) {
    return '자료 분석이 끝나면 열립니다.';
  }
  return s.materials.some((m) => m.status === 'FAILED') ? '분석에 실패한 자료를 다시 분석하거나 삭제하면 열립니다.' : null;
}

/** 사람의 검토를 기다리는 판(현재 판이 DRAFT)이 있는가. */
export function reviewPending(s: Snapshot): boolean {
  return (['PLAN', 'SCRIPT', 'SCENES'] as const).some((stage) => currentVersion(s, stage)?.status === 'DRAFT');
}

function currentOf(s: Snapshot, stage: StageName, versionId: number): VersionRow {
  const row = s.versions.find((r) => r.id === versionId && r.stage === stage);
  if (row === undefined) {
    throw new TransitionError(`${STAGE_LABELS[stage]} 버전을 찾을 수 없습니다(#${versionId}).`);
  }
  if (row.status === 'SUPERSEDED' || currentVersion(s, stage)?.id !== row.id) {
    throw new TransitionError(`이전 버전입니다(${STAGE_LABELS[stage]} v${row.version}). 현재 버전에서 검토하세요.`);
  }
  return row;
}

function requireIdle(s: Snapshot): void {
  const busy = s.activeJobs.find((j) => STAGE_JOB_KINDS.has(j.kind));
  if (busy !== undefined) {
    throw new TransitionError(`단계 작업이 대기 중이거나 실행 중입니다(작업 #${busy.id}). 끝난 뒤에 다시 시도하세요.`);
  }
}

function requireUpstreamApproved(s: Snapshot, stage: StageName, verb: string): void {
  const prev = PREV_STAGE[stage];
  if (prev !== null && currentVersion(s, prev)?.status !== 'APPROVED') {
    throw new TransitionError(
      `이전 단계(${STAGE_LABELS[prev]})가 승인되지 않아 ${STAGE_LABELS[stage]}을 ${verb} 수 없습니다. ${STAGE_LABELS[prev]}부터 승인하세요.`,
    );
  }
}

function requireMaterialsDone(s: Snapshot): void {
  if (s.materials.length === 0 && s.briefs === 0) {
    throw new TransitionError('자료나 설명을 먼저 넣으세요. 기획은 자료와 설명을 바탕으로 짭니다.');
  }
  const pending = s.materials.filter((m) => m.status === 'NEW' || m.status === 'ANALYZING');
  if (pending.length > 0) {
    throw new TransitionError(
      `자료 분석이 끝나지 않았습니다: ${pending.map((m) => m.file).join(', ')}. 분석이 모두 끝난 뒤 기획을 시작하세요.`,
    );
  }
  const failed = s.materials.filter((m) => m.status === 'FAILED');
  if (failed.length > 0) {
    throw new TransitionError(
      `분석에 실패한 자료가 있습니다: ${failed.map((m) => m.file).join(', ')}. 「다시 분석」하거나 삭제한 뒤 기획을 시작하세요.`,
    );
  }
}
