/**
 * 연구 하네스(에이전트 일곱 역할이 연구 저장소에 작업마다 PR 을 올리는 흐름)의 서버, 화면 공용 상수와 응답 모양.
 * 이 파일은 아무것도 가져오지 않는다(화면 빌드가 그대로 묶는다).
 */

/** 역할 일곱. manager 는 대화와 조율, verifier 는 검증, 나머지는 작업자다. */
export const ROLES = ['manager', 'researcher', 'verifier', 'literature', 'experiment', 'analysis', 'writer'] as const;
export type Role = (typeof ROLES)[number];
/** 작업을 맡을 수 있는 역할(Manager 가 `assign_task` 로 고른다). */
export const WORKER_ROLES = ['researcher', 'literature', 'experiment', 'analysis', 'writer'] as const satisfies readonly Role[];
export type WorkerRole = (typeof WORKER_ROLES)[number];
export const ROLE_LABELS: Readonly<Record<Role, string>> = {
  manager: 'Research Manager',
  researcher: 'Research',
  verifier: 'Verification',
  literature: 'Literature',
  experiment: 'Experiment',
  analysis: 'Analysis',
  writer: 'Paper Writing',
};

/** 하네스 작업 종류(core 작업 줄의 kind). 역할마다 하나. */
export const HARNESS_JOB_KINDS = ['H_MANAGER', 'H_WORK', 'H_VERIFY'] as const;
export type HarnessJobKind = (typeof HARNESS_JOB_KINDS)[number];
export const HARNESS_JOB_LABELS: Readonly<Record<HarnessJobKind, string>> = {
  H_MANAGER: 'Manager',
  H_WORK: '연구 작업',
  H_VERIFY: '검증',
};

/**
 * 작업 하나의 상태.
 * QUEUED -> WORKING -> (WAITING_RUN -> WORKING) -> COMMITTING -> VERIFYING -> (FIXING -> COMMITTING -> VERIFYING)* ->
 * PUBLISHING -> MERGED. 승인이 필요하면 AWAITING_APPROVAL, 검증을 세 번 못 넘으면 ESCALATED.
 */
export const TASK_STATES = [
  'QUEUED',
  'WORKING',
  'WAITING_RUN',
  'COMMITTING',
  'AWAITING_APPROVAL',
  'VERIFYING',
  'FIXING',
  'PUBLISHING',
  'MERGED',
  'NO_CHANGES',
  'ESCALATED',
  'FAILED',
  'CANCELLED',
] as const;
export type TaskState = (typeof TASK_STATES)[number];
export const TASK_STATE_LABELS: Readonly<Record<TaskState, string>> = {
  QUEUED: '대기',
  WORKING: '작업 중',
  WAITING_RUN: '실험 대기',
  COMMITTING: '커밋 중',
  AWAITING_APPROVAL: '승인 대기',
  VERIFYING: '검증 중',
  FIXING: '수정 중',
  PUBLISHING: 'PR 올리는 중',
  MERGED: '병합됨',
  NO_CHANGES: '바뀐 것 없음',
  ESCALATED: '사람 판단 필요',
  FAILED: '실패',
  CANCELLED: '취소',
};
export const TERMINAL_TASK_STATES: readonly TaskState[] = ['MERGED', 'NO_CHANGES', 'ESCALATED', 'FAILED', 'CANCELLED'];

/** 검증을 못 넘었을 때 수정과 재검증을 되풀이하는 최대 횟수. 넘으면 ESCALATED. */
export const MAX_FIX_ROUNDS = 3;
/** 사람 메시지 하나 뒤 Manager 가 스스로 이어 가는 차례의 최대 수(작업 결과를 받고 다음 작업을 정하는 차례). */
export const AUTONOMY_BUDGET = 8;

/** 승인 요청 종류. 핵심 주장, 판정 기준, 규칙, 에이전트 지침, 범위 변경, 보호 파일 변경(작업이 고친 것), 그 밖 큰 결정. */
export const APPROVAL_KINDS = ['charter', 'criteria', 'rule', 'agents', 'scope', 'protected-change', 'decision'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export const APPROVAL_KIND_LABELS: Readonly<Record<ApprovalKind, string>> = {
  charter: '핵심 주장',
  criteria: '판정 기준',
  rule: '규칙',
  agents: '에이전트 지침',
  scope: '범위 변경',
  'protected-change': '보호 파일 변경',
  decision: '큰 결정',
};
export const APPROVAL_STATES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ApprovalState = (typeof APPROVAL_STATES)[number];

export const RUN_STATES = ['STARTING', 'RUNNING', 'DONE', 'FAILED', 'STOPPED'] as const;
export type RunState = (typeof RUN_STATES)[number];
export const RUN_STATE_LABELS: Readonly<Record<RunState, string>> = {
  STARTING: '시작 중',
  RUNNING: '도는 중',
  DONE: '끝남',
  FAILED: '실패',
  STOPPED: '멈춤',
};

/** 검증 보고서의 문제 하나(구상 7절). */
export interface ReportIssue {
  readonly id: string;
  readonly file: string;
  readonly location: string;
  readonly type: string;
  readonly observed: string;
  readonly rule: string;
  readonly reason: string;
  readonly owner: string;
  readonly request: string;
}
/** 재검증: 앞 보고서의 문제 번호마다 해소 여부. */
export interface RecheckItem {
  readonly id: string;
  readonly resolved: boolean;
  readonly note: string;
}
export type Verdict = 'pass' | 'fail';

/** 작업자가 `submit_work` 로 낸 것. */
export interface Submission {
  readonly summary: string;
  readonly claims: readonly string[];
  readonly evidence: readonly string[];
  readonly files: readonly string[];
  readonly notes: string;
  readonly followups: readonly string[];
  readonly awaitRuns: readonly number[];
  /** 수정 차례의 답: 요청 번호마다 무엇을 고쳤는가. */
  readonly responses: readonly { readonly id: string; readonly answer: string }[];
}

export interface TaskView {
  readonly id: number;
  readonly projectId: number;
  readonly role: WorkerRole;
  readonly title: string;
  readonly goal: string;
  readonly claims: readonly string[];
  readonly acceptance: string;
  readonly state: TaskState;
  readonly stateLabel: string;
  readonly branch: string | null;
  readonly iteration: number;
  readonly submission: Submission | null;
  readonly prNumber: number | null;
  readonly prUrl: string | null;
  readonly error: string | null;
  readonly approvalId: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ReportView {
  readonly id: number;
  readonly taskId: number;
  readonly iteration: number;
  readonly verdict: Verdict;
  readonly summary: string;
  readonly issues: readonly ReportIssue[];
  readonly rechecks: readonly RecheckItem[];
  readonly createdAt: number;
}

export interface ApprovalView {
  readonly id: number;
  readonly projectId: number;
  readonly taskId: number | null;
  readonly kind: ApprovalKind;
  readonly kindLabel: string;
  readonly title: string;
  readonly reason: string;
  readonly proposal: string;
  readonly state: ApprovalState;
  readonly comment: string | null;
  readonly createdAt: number;
  readonly decidedAt: number | null;
}

export interface RunView {
  readonly id: number;
  readonly projectId: number;
  readonly taskId: number | null;
  readonly profile: string;
  readonly params: Readonly<Record<string, string>>;
  readonly executor: string;
  readonly state: RunState;
  readonly stateLabel: string;
  readonly runDir: string;
  readonly exitCode: number | null;
  readonly error: string | null;
  readonly done: number;
  readonly total: number | null;
  readonly startedAt: number;
  readonly endedAt: number | null;
}

export interface ManagerMessageView {
  readonly id: number;
  readonly author: 'user' | 'manager' | 'system';
  readonly text: string;
  readonly jobId: number | null;
  readonly createdAt: number;
}

export interface FollowupView {
  readonly id: number;
  readonly taskId: number | null;
  readonly title: string;
  readonly reason: string;
  readonly createdAt: number;
}

/** 실험 그래프 한 줄: 그룹(노드) 하나의 지표 하나. t 는 실행 시작부터 초. */
export interface SeriesLine {
  readonly group: string;
  readonly metric: string;
  readonly points: readonly (readonly [number, number])[];
}

/** 구조 파일 항목 하나(`## ID 제목` + `- 키: 값`). */
export interface GovernanceEntry {
  readonly id: string;
  readonly title: string;
  readonly fields: Readonly<Record<string, string>>;
}
export interface GovernanceRule {
  readonly number: number;
  readonly path: string;
  readonly status: string;
  readonly title: string;
}
export interface GovernanceView {
  readonly present: boolean;
  readonly charter: readonly GovernanceEntry[];
  readonly evidence: readonly GovernanceEntry[];
  readonly scope: readonly GovernanceEntry[];
  readonly criteria: readonly GovernanceEntry[];
  readonly rules: readonly GovernanceRule[];
  readonly profiles: readonly { readonly id: string; readonly label: string }[];
}

export interface HarnessStatusView {
  readonly enabled: boolean;
  readonly governance: boolean;
  readonly reason: string | null;
  readonly autoMerge: boolean;
  readonly executor: string;
  readonly budgetLeft: number;
  readonly managerBusy: boolean;
}

/** 작업 상세: 작업, 검증 보고서(차례마다), 그 작업의 실험 실행. */
export interface HarnessTaskDetail {
  readonly task: TaskView;
  readonly reports: readonly ReportView[];
  readonly runs: readonly RunView[];
}

export interface FileNode {
  readonly name: string;
  readonly path: string;
  readonly dir: boolean;
  readonly size: number | null;
}
