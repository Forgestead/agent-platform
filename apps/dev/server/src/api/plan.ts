/** 계획(목표를 이슈로 나눠 순서대로 진행) API 의 모양. 서버(`http/plan-routes.ts`)와 화면이 함께 쓴다. */

/** `GET, POST /api/plans/limits`: 계획의 시간대와 하루 한도 */
export type { AutoLimits, AutoLimitsView } from '@forgestead/agent-core/api/auto.ts';

/**
 * - DRAFTING: 저장소를 조사해 이슈로 나누는 중
 * - REVIEW: 사용자의 승인을 기다린다
 * - RUNNING: 승인한 이슈를 순서대로 진행한다
 * - PAUSED: 진행하다 멈췄다. 이유는 `note`
 * - DONE: 모든 이슈가 끝났다
 * - CLOSED: 끝내지 않고 닫았다
 * - FAILED: 초안을 만들지 못했다
 */
export type PlanState = 'DRAFTING' | 'REVIEW' | 'RUNNING' | 'PAUSED' | 'DONE' | 'CLOSED' | 'FAILED';

/** WAITING: 아직 GitHub 에 등록하지 않았다. RUNNING: 등록했고 이슈 에이전트가 진행한다. */
export type PlanIssueState = 'WAITING' | 'RUNNING' | 'DONE' | 'SKIPPED';

export interface PlanIssueView {
  readonly id: number;
  readonly title: string;
  /** 이슈 본문(마크다운) */
  readonly body: string;
  readonly state: PlanIssueState;
  readonly number: number | null;
  readonly url: string | null;
  /** 이슈 에이전트의 세션. 아직 없으면 null */
  readonly session: { readonly id: number; readonly state: string; readonly prUrl: string | null } | null;
}

export interface PlanRow {
  readonly id: number;
  readonly project: string;
  readonly title: string;
  readonly state: PlanState;
  readonly note: string | null;
  /** 사용자가 스스로 일시정지했다 */
  readonly held: boolean;
  /** 다음 이슈를 아직 시작하지 않는 이유(통합 화면의 배분, 계획의 한도). 없으면 null */
  readonly waiting: string | null;
  /** 끝났거나 건너뛴 이슈 수 */
  readonly finished: number;
  readonly total: number;
  /** 지금 차례인 이슈의 제목. 진행 중이 아니면 null */
  readonly current: string | null;
  /** 지금 차례인 이슈를 맡은 세션. 아직 없거나 진행 중이 아니면 null */
  readonly currentSession: { readonly id: number; readonly state: string } | null;
  /** 이 계획의 이슈를 맡은 세션 모두(작업 목록에서 계획 하나로 묶는다) */
  readonly sessionIds: readonly number[];
  readonly updatedAt: string;
}

/** `GET /api/plans` */
export interface PlanList {
  readonly enabled: boolean;
  /** 계획을 세울 수 있는 저장소(대상 프로젝트) */
  readonly projects: readonly string[];
  readonly plans: readonly PlanRow[];
}

/** `GET /api/plans/:id`. 없으면 404 */
export interface PlanView extends PlanRow {
  readonly goal: string;
  /** 초안의 요약(마크다운) */
  readonly summary: string;
  /** 초안을 만든 조사의 id. 조사 화면에서 근거를 볼 때 쓴다 */
  readonly jobId: number | null;
  readonly issues: readonly PlanIssueView[];
  readonly createdAt: string;
}

/** `POST /api/plans/:id/issues` 의 본문(JSON). 승인 전에 목록을 통째로 바꾼다 */
export interface PlanIssuesInput {
  readonly issues: readonly { readonly title: string; readonly body: string }[];
}

/** `POST /api/plans` */
export type PlanCreateResult =
  { readonly ok: true; readonly result: string; readonly id: number } | { readonly ok: false; readonly result: string };
