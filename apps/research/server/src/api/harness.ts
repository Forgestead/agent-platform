/**
 * 연구 하네스(에이전트 아홉 역할이 연구 저장소에 작업마다 PR 을 올리는 흐름)의 서버, 화면 공용 상수와 응답 모양.
 * 이 파일은 모양(type)만 가져온다(화면 빌드가 그대로 묶는다).
 */
import type { HourRange, PaceKind } from '@forgestead/agent-core/api/auto.ts';

export type { HourRange };

/** 역할 아홉. manager 는 대화와 조율, verifier 는 검증, auditor 는 진행 점검과 확인 자료, reviewer 는 원고 점검, 나머지는 작업자다. */
export const ROLES = [
  'manager',
  'researcher',
  'verifier',
  'auditor',
  'reviewer',
  'literature',
  'experiment',
  'analysis',
  'writer',
] as const;
export type Role = (typeof ROLES)[number];
/** 작업을 맡을 수 있는 역할(Manager 가 `assign_task` 로 고른다). */
export const WORKER_ROLES = ['researcher', 'literature', 'experiment', 'analysis', 'writer'] as const satisfies readonly Role[];
export type WorkerRole = (typeof WORKER_ROLES)[number];
export const ROLE_LABELS: Readonly<Record<Role, string>> = {
  manager: 'Research Manager',
  researcher: 'Research',
  verifier: 'Verification',
  auditor: 'Progress Audit',
  reviewer: 'Paper Review',
  literature: 'Literature',
  experiment: 'Experiment',
  analysis: 'Analysis',
  writer: 'Paper Writing',
};
/** 화면에 적는 작업 역할 이름. {@link ROLE_LABELS} 는 에이전트 지침과 PR 에 쓴다. */
export const WORKER_NAMES: Readonly<Record<WorkerRole, string>> = {
  researcher: '연구',
  literature: '문헌',
  experiment: '실험',
  analysis: '분석',
  writer: '원고',
};

/** 하네스 작업 종류(core 작업 줄의 kind). 역할마다 하나. */
export const HARNESS_JOB_KINDS = ['H_MANAGER', 'H_WORK', 'H_VERIFY', 'H_AUDIT', 'H_PAPER', 'H_SUBMIT', 'H_REPLY', 'H_OBJECT'] as const;
export type HarnessJobKind = (typeof HARNESS_JOB_KINDS)[number];
export const HARNESS_JOB_LABELS: Readonly<Record<HarnessJobKind, string>> = {
  H_MANAGER: 'Manager',
  H_WORK: '연구 작업',
  H_VERIFY: '검증',
  H_AUDIT: '진행 점검',
  H_PAPER: '원고 점검',
  H_SUBMIT: '투고 준비',
  H_REPLY: '심사 대응',
  H_OBJECT: '반대 검토',
};

/**
 * 작업 하나의 상태.
 * QUEUED -> WORKING -> (WAITING_RUN -> WORKING) -> COMMITTING -> VERIFYING -> (FIXING -> COMMITTING -> VERIFYING)* ->
 * PUBLISHING -> MERGED. 파일을 바꾸지 않은 작업은 검증을 통과하면 CONCLUDED(NO_CHANGES 는 0.23.0 전의 검증하지 않은 끝). 승인이 필요하면 AWAITING_APPROVAL, 검증을 세 번 못 넘으면 ESCALATED.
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
  'CONCLUDED',
  'ESCALATED',
  'FAILED',
  'CANCELLED',
] as const;
export type TaskState = (typeof TASK_STATES)[number];

/** 맡긴 일이 지나는 네 단계. 화면의 진행 막대가 이 차례로 선다. */
export const TASK_STEPS = ['작업', '검증', 'PR', '반영'] as const;
/** 상태의 색: 진행 중, 사람 차례, 검증 통과, 실패, 뜻 없음. */
export type CheckTone = 'busy' | 'wait' | 'ok' | 'bad' | 'plain';
export interface Check {
  readonly label: string;
  readonly tone: CheckTone;
}
export interface TaskProgress extends Check {
  /** 지금 서 있는 단계(`TASK_STEPS` 의 번호). 실패, 취소처럼 더 가지 않는 일은 null. */
  readonly step: number | null;
}
const TASK_PROGRESS: Readonly<Record<TaskState, TaskProgress>> = {
  QUEUED: { label: '작업 중', tone: 'busy', step: 0 },
  WORKING: { label: '작업 중', tone: 'busy', step: 0 },
  WAITING_RUN: { label: '작업 중', tone: 'busy', step: 0 },
  COMMITTING: { label: '작업 중', tone: 'busy', step: 0 },
  AWAITING_APPROVAL: { label: '승인 대기', tone: 'wait', step: 0 },
  VERIFYING: { label: '검증 중', tone: 'busy', step: 1 },
  FIXING: { label: '수정 중', tone: 'busy', step: 1 },
  PUBLISHING: { label: '검증 통과', tone: 'ok', step: 2 },
  MERGED: { label: '검증 통과', tone: 'ok', step: 3 },
  NO_CHANGES: { label: '바뀐 것 없음', tone: 'plain', step: null },
  CONCLUDED: { label: '검증 통과', tone: 'ok', step: null },
  ESCALATED: { label: '사람 판단 필요', tone: 'wait', step: 1 },
  FAILED: { label: '실패', tone: 'bad', step: null },
  CANCELLED: { label: '취소', tone: 'plain', step: null },
};
/**
 * 작업 상태의 라벨과 단계. 바로 한 일과 검증을 거친 일이 섞여 보이지 않게 모든 화면이 이것 하나를 쓴다.
 * 실패와 취소는 앞서 검증을 통과했어도 「검증 통과」로 보이지 않는다.
 */
export function taskProgress(state: TaskState): TaskProgress {
  return TASK_PROGRESS[state];
}

/** 상태 라벨 아래에 붙는 한 줄 설명. */
export const TASK_STATE_NOTES: Readonly<Record<TaskState, string>> = {
  QUEUED: '차례를 기다리고 있습니다.',
  WORKING: '에이전트가 작업하고 있습니다. 끝나면 다른 에이전트가 검증합니다.',
  WAITING_RUN: '실험 실행이 끝나기를 기다리고 있습니다.',
  COMMITTING: '작업한 내용을 커밋하고 있습니다.',
  AWAITING_APPROVAL: '승인이 필요한 파일을 바꿔 승인을 기다립니다.',
  VERIFYING: '다른 에이전트가 결과를 검증하고 있습니다. 통과하기 전에는 연구에 반영되지 않습니다.',
  FIXING: '검증에서 나온 문제를 고치고 있습니다. 다시 검증합니다.',
  PUBLISHING: '검증을 통과해 PR을 올렸습니다. 병합되면 연구에 반영됩니다.',
  MERGED: '검증을 통과하고 연구에 반영됐습니다.',
  NO_CHANGES: '파일을 바꾸지 않고 끝났습니다. 검증은 하지 않았습니다.',
  CONCLUDED: '파일을 바꾸지 않은 결론이 검증을 통과했습니다.',
  ESCALATED: '자동으로 해결하지 못했습니다. 내용을 확인하고 대화에서 방향을 알려 주세요.',
  FAILED: '실패했습니다. 연구에 반영되지 않았습니다.',
  CANCELLED: '취소했습니다. 연구에 반영되지 않았습니다.',
};
export const TERMINAL_TASK_STATES: readonly TaskState[] = ['MERGED', 'NO_CHANGES', 'CONCLUDED', 'ESCALATED', 'FAILED', 'CANCELLED'];

/** 검증을 못 넘었을 때 수정과 재검증을 되풀이하는 최대 횟수. 넘으면 ESCALATED. */
export const MAX_FIX_ROUNDS = 3;
/** 사람 메시지 하나 뒤 Manager 가 스스로 이어 가는 차례의 최대 수(작업 결과를 받고 다음 작업을 정하는 차례). */
export const AUTONOMY_BUDGET = 8;

/** 승인 요청 종류. 핵심 주장, 판정 기준, 규칙, 에이전트 지침, 범위 변경, 보호 파일 변경(작업이 고친 것), 그 밖 큰 결정. */
export const APPROVAL_KINDS = [
  'charter',
  'criteria',
  'rule',
  'agents',
  'scope',
  'protected-change',
  'decision',
  'stuck',
  'dispute',
  'result',
  'audit',
] as const;
/** 서버만 올리는 승인 요청. 에이전트 도구로는 고를 수 없다. */
export const SERVER_APPROVAL_KINDS: readonly ApprovalKind[] = ['protected-change', 'stuck', 'dispute', 'result', 'audit'];
/** 연구의 방향이 정해지는 관문. 정하기 전에 볼 확인 자료를 따로 만든다. */
export const GATE_KINDS: readonly ApprovalKind[] = ['charter', 'criteria', 'scope', 'result'];
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export const APPROVAL_KIND_LABELS: Readonly<Record<ApprovalKind, string>> = {
  charter: '핵심 주장',
  criteria: '판정 기준',
  rule: '규칙',
  agents: '에이전트 지침',
  scope: '범위 변경',
  'protected-change': '보호 파일 변경',
  decision: '큰 결정',
  stuck: '진전 없음',
  dispute: '검증 불일치',
  result: '결과 확정',
  audit: '진행 점검',
};
export const APPROVAL_STATES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ApprovalState = (typeof APPROVAL_STATES)[number];

/** 결정의 선택지. 고르면 그 뜻대로 이어 간다. */
export interface ApprovalOption {
  readonly label: string;
  /** 고르면 어떻게 되는가. */
  readonly effect: string;
}

/** 관문을 정하기 전에 보는 확인 자료. 제안한 에이전트가 아니라 점검 에이전트가 쓴다. */
export interface GateBrief {
  /** 무엇을 정하는가. 이 분야를 모르는 사람도 읽을 말로. */
  readonly plain: string;
  readonly why: string;
  readonly weakest: string;
  /** 심사자가 물을 만한 것. */
  readonly questions: readonly string[];
  /** 가장 중요한 그림(연구 폴더 기준 경로). 없으면 null. */
  readonly figure: string | null;
  /** 원본 자료(연구 폴더 기준 경로). */
  readonly sources: readonly { readonly label: string; readonly path: string }[];
}
export type BriefState = 'WRITING' | 'READY' | 'FAILED';
/** 이 결정과 이어진 작업의 독립 검증 의견. */
export interface CheckNote {
  readonly taskId: number;
  readonly title: string;
  readonly verdict: Verdict;
  readonly summary: string;
}

/** 실험을 돌리는 PC 의 상태. 재지 못한 칸은 null. */
export interface MachineState {
  readonly os: string;
  readonly cpu: string | null;
  readonly cores: number | null;
  readonly memoryMb: number | null;
  /** 쓸 수 있는 메모리(%). */
  readonly freePercent: number | null;
  /** 모든 코어를 합친 사용량(%). */
  readonly cpuPercent: number | null;
  readonly power: 'ac' | 'battery' | null;
  readonly tools: readonly string[];
  /** CPU 를 많이 쓰는 프로그램. `cpu` 는 코어 하나를 100 으로 본 값. */
  readonly top: readonly { readonly name: string; readonly cpu: number }[];
}

/** 실험을 돌릴 서버(SSH). `checked` 는 마지막 「연결 확인」. */
export interface ServerView {
  readonly id: number;
  readonly name: string;
  readonly host: string;
  readonly checked: ServerCheck | null;
}
export interface ServerCheck {
  readonly at: number;
  /** 비면 쓸 수 있다. */
  readonly problems: readonly string[];
  /** 쓸 수는 있지만 지금 측정하기에는 바쁘다. */
  readonly notes: readonly string[];
  readonly machine: MachineState | null;
}

/** 재는 값이 PC 상태에 흔들리는 실험(measure)과 다시 돌려도 같은 값이 나오는 실험(compute). 프로필이 정한다. */
export const RUN_KINDS = ['measure', 'compute'] as const;
export type RunKind = (typeof RUN_KINDS)[number];
export const RUN_KIND_LABELS: Readonly<Record<RunKind, string>> = { measure: '측정 실험', compute: '계산 실험' };

/** 시작하지 못하고 기다리는 까닭. `agents` 와 `hours` 는 저절로 풀리고, `machine` 은 사람이 도울 수 있고, `offline` 은 서버가 켜져야 한다. */
export interface RunWait {
  readonly kind: 'agents' | 'machine' | 'offline' | 'hours';
  readonly text: string;
}
/** 측정 도중의 방해. 회차를 지우지 않고 표시만 한다. */
export interface Disturbance {
  readonly at: number;
  readonly text: string;
}
/** 같은 프로필로 같은 주장을 시험한 횟수(서버가 센다). */
export interface Attempt {
  /** 이 실행이 몇 번째인가. */
  readonly no: number;
  readonly total: number;
  readonly judged: number;
  readonly failed: number;
}

export const RUN_STATES = ['STARTING', 'RUNNING', 'DONE', 'FAILED', 'STOPPED'] as const;
export type RunState = (typeof RUN_STATES)[number];
export const RUN_STATE_LABELS: Readonly<Record<RunState, string>> = {
  STARTING: '시작 중',
  RUNNING: '실행 중',
  DONE: '끝남',
  FAILED: '실패',
  STOPPED: '멈춤',
};

/**
 * 에이전트가 돌린 실험의 검증 표시. 실행이 끝나도 그 실험을 맡은 작업이 검증을 통과하기 전에는 검증된 결과가 아니다.
 * 도는 중이거나 실패한 실행은 결과가 없으므로 null(실행 상태만 보인다).
 */
export function runCheck(run: RunState, task: TaskState | null): Check | null {
  if (run !== 'DONE') {
    return null;
  }
  switch (task) {
    case 'PUBLISHING':
    case 'MERGED':
    case 'CONCLUDED':
      return { label: '검증 통과', tone: 'ok' };
    case 'VERIFYING':
    case 'FIXING':
      return { label: '검증 중', tone: 'busy' };
    default:
      return { label: '검증 전', tone: 'plain' };
  }
}

/**
 * 실험의 목적. 판정은 판정 기준을 확정한 뒤에만 시작하고 주장을 지지하거나 반박하는 데 쓴다. 탐색은 언제든 되지만 판정에 쓰지 못한다.
 */
export const RUN_PURPOSES = ['judge', 'explore'] as const;
export type RunPurpose = (typeof RUN_PURPOSES)[number];
export const RUN_PURPOSE_LABELS: Readonly<Record<RunPurpose, string>> = { judge: '판정', explore: '탐색' };

/** 검증 에이전트가 제출을 보기 전에 원시 결과에서 계산한 값 하나. */
export interface BlindValue {
  readonly name: string;
  readonly value: string;
  readonly how: string;
}
/** 먼저 계산한 값과 제출한 값의 비교. */
export interface Comparison {
  readonly name: string;
  readonly mine: string;
  readonly theirs: string;
  readonly match: boolean;
  readonly note: string;
}
export interface BlindView {
  readonly id: number;
  readonly iteration: number;
  readonly values: readonly BlindValue[];
  readonly judgement: string;
  /** 계산하지 못한 이유. 계산했으면 빈 글. */
  readonly blocked: string;
  readonly createdAt: number;
}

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
  /** 하면서 정한 방법. 0.27.0 전의 제출에는 없다. */
  readonly decisions?: readonly TaskDecision[];
}
/** 작업하면서 정한 방법과 버린 길. 검증을 통과하면 결정 기록에 남는다. */
export interface TaskDecision {
  readonly title: string;
  readonly outcome: string;
  readonly reason: string;
  readonly alternatives: readonly { readonly text: string; readonly why: string }[];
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
  readonly tone: CheckTone;
  /** 지금 서 있는 단계(`TASK_STEPS`). */
  readonly step: number | null;
  readonly note: string;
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
  readonly compared: readonly Comparison[];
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
  /** 이 결정이 걸린 주장. */
  readonly claims: readonly string[];
  /** 비어 있으면 승인과 거절만 있다. */
  readonly options: readonly ApprovalOption[];
  /** 고른 선택지의 번호. */
  readonly choice: number | null;
  /** 확인 자료. 관문이 아닌 요청은 둘 다 null. */
  readonly brief: GateBrief | null;
  readonly briefState: BriefState | null;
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
  readonly check: Check | null;
  /** 0.23.0 전의 실행은 목적을 밝히지 않아 null. */
  readonly purpose: RunPurpose | null;
  readonly purposeLabel: string | null;
  /** 이 실험을 판정하는 기준(EC). */
  readonly criteria: readonly string[];
  /** 0.24.0 전의 실행은 null. */
  readonly kindLabel: string | null;
  readonly wait: RunWait | null;
  readonly machine: MachineState | null;
  readonly disturbances: readonly Disturbance[];
  readonly attempt: Attempt;
  /** 이 실험을 돌린 작업의 제목. */
  readonly taskTitle: string | null;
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

/** 대화에서 나온 할 일: 답이 끝나기를 기다림, 진행 에이전트에게 넘김, 넘기지 않음(답이 실패했거나 옛 버전에서 대화로 계속한 것). */
export type HandoffState = 'SUGGESTED' | 'SENT' | 'KEPT';
export interface HandoffView {
  readonly id: number;
  /** 제안한 대화 차례. */
  readonly jobId: number;
  readonly title: string;
  readonly brief: string;
  readonly reason: string;
  readonly state: HandoffState;
  /** 실제로 맡긴 내용(사람이 고친 것). */
  readonly sentText: string | null;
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

/** 폐지한 주장이나 근거의 상태 칸. */
export const RETIRED_STATE = '폐지';

/** 주장의 처지. 근거가 양쪽에 있으면 MIXED, 지지도 반박도 없으면 OPEN. */
export type ClaimStanding = 'SUPPORTED' | 'REFUTED' | 'MIXED' | 'OPEN';
export const CLAIM_STANDING_LABELS: Readonly<Record<ClaimStanding, string>> = {
  SUPPORTED: '근거 있음',
  REFUTED: '반대 결과',
  MIXED: '엇갈림',
  OPEN: '아직 모름',
};
export interface EvidenceCount {
  readonly total: number;
  /** 플랫폼의 독립 검증을 통과한 수. */
  readonly verified: number;
}
/** 하위 주장 하나의 현황. 서버가 기준 문서와 기록에서 센다. */
export interface ClaimStatus {
  readonly id: string;
  readonly title: string;
  readonly standing: ClaimStanding;
  readonly support: EvidenceCount;
  readonly refute: EvidenceCount;
  /** 방향이 부분, 미확정인 근거. */
  readonly open: number;
  /** 문서에는 검증됨이라고 적혀 있지만 플랫폼이 검증한 기록이 없는 근거. */
  readonly documentOnly: number;
  /** 확정된 판정 기준(EC). */
  readonly criteria: readonly string[];
  readonly trials: number;
  readonly judged: number;
}

export interface HarnessStatusView {
  readonly enabled: boolean;
  readonly governance: boolean;
  readonly reason: string | null;
  readonly autoMerge: boolean;
  readonly executor: string;
  /** 역할별 모델. 없는 역할은 기본 모델을 쓴다. */
  readonly models: RoleModels;
  readonly budgetLeft: number;
  readonly managerBusy: boolean;
}

/**
 * 자동 진행. OFF 는 시작한 적이 없거나 끝낸 것이라 시킨 일만 이어서 하고, PAUSED 는 새 일을 시작하지 않는다.
 */
export const AUTO_MODES = ['OFF', 'ON', 'PAUSED'] as const;
export type AutoMode = (typeof AUTO_MODES)[number];
/** 하루에 스스로 고르는 일의 수(바퀴). */
export const DEFAULT_DAILY_ROUNDS = 5;
export const MAX_DAILY_ROUNDS = 50;
/** 같은 주장에서 진전 없이 이만큼 돌면 방법을 바꾸게 하고, 이만큼 돌면 멈추고 사람에게 묻는다. */
export const CHANGE_AFTER = 2;
export const STOP_AFTER = 3;

export type RoleModels = Readonly<Partial<Record<Role, string>>>;

/**
 * 한 바퀴의 결과. progress 는 검증된 근거가 늘었거나 판정이 났거나 기준이 정해진 것(반박도 진전이다), none 은 진전 없음,
 * skip 은 진전을 따지지 않는 것(문헌과 원고, 사람을 기다리는 일).
 */
export type ClaimResult = 'progress' | 'none' | 'skip';
export const ROUND_OUTCOMES = ['progress', 'none', 'skip', 'idle', 'failed'] as const;
export type RoundOutcome = (typeof ROUND_OUTCOMES)[number];
export const ROUND_OUTCOME_LABELS: Readonly<Record<RoundOutcome, string>> = {
  progress: '진전 있음',
  none: '진전 없음',
  skip: '완료',
  idle: '할 일 없음',
  failed: '실패',
};
export type RoundState = 'CHOOSING' | 'WORKING' | 'DONE';
export interface RoundView {
  readonly id: number;
  readonly no: number;
  /** 스스로 골랐는가, 사람이 시켰는가. */
  readonly trigger: 'auto' | 'user';
  readonly state: RoundState;
  /** 이 일을 고른 이유. */
  readonly reason: string;
  readonly claims: readonly string[];
  readonly tasks: readonly { readonly id: number; readonly title: string }[];
  readonly outcome: RoundOutcome | null;
  readonly outcomeLabel: string | null;
  readonly startedAt: number;
  readonly endedAt: number | null;
}

/** 다음 바퀴를 시작하지 않는 까닭. */
/** `shell-*` 는 통합 화면의 배분이 막은 것 */
export type LoopHold = 'limit' | 'hours' | 'usage' | 'idle' | 'failed' | `shell-${PaceKind}`;
export interface LoopView {
  readonly mode: AutoMode;
  readonly dailyRounds: number;
  readonly usedToday: number;
  /** null 이면 하루 종일. */
  readonly hours: HourRange | null;
  readonly measureHours: HourRange | null;
  readonly current: RoundView | null;
  readonly hold: { readonly kind: LoopHold; readonly text: string } | null;
  /** 마지막으로 정한 다음 할 일. */
  readonly next: readonly string[];
  readonly recent: readonly RoundView[];
  /** 멈춘 주장(다시 시작할 수 있다). */
  readonly heldClaims: readonly string[];
  /** 지금 도는 실험 수(일시정지할 때 끝낼지 중단할지 묻는다). */
  readonly activeRuns: number;
}

/** 작업 상세: 작업, 검증 보고서(차례마다), 그 작업의 실험 실행. */
export interface HarnessTaskDetail {
  readonly task: TaskView;
  readonly reports: readonly ReportView[];
  /** 결론을 가리고 먼저 계산한 값. */
  readonly blinds: readonly BlindView[];
  readonly runs: readonly RunView[];
}

export interface FileNode {
  readonly name: string;
  readonly path: string;
  readonly dir: boolean;
  readonly size: number | null;
}

// ── 점검

/** 자동 진행 중인 연구를 이 간격으로 점검한다. */
export const AUDIT_EVERY_DAYS = 14;
/** 서버가 센 사실. 점검 에이전트는 이것에 의견을 붙인다. */
export interface AuditFacts {
  readonly since: number;
  readonly days: number;
  readonly rounds: number;
  readonly progressed: number;
  /** 주장마다 쓴 노력. */
  readonly claims: readonly {
    readonly id: string;
    readonly title: string;
    readonly standing: ClaimStanding;
    readonly tasks: number;
    readonly runs: number;
    /** 전체 작업에서 차지하는 비율(%). */
    readonly share: number;
    readonly stalled: number;
  }[];
  /** 어느 하위 주장에도 닿지 않은 작업. */
  readonly stray: readonly { readonly id: number; readonly title: string }[];
}
export interface AuditConcern {
  readonly claim: string;
  readonly observed: string;
  readonly suggestion: string;
}
export type AuditState = 'RUNNING' | 'DONE' | 'FAILED';
export interface AuditView {
  readonly id: number;
  readonly state: AuditState;
  readonly facts: AuditFacts;
  readonly summary: string;
  readonly concerns: readonly AuditConcern[];
  readonly createdAt: number;
  readonly endedAt: number | null;
}

// ── 지난번 이후

export interface ClaimChange {
  readonly id: string;
  readonly title: string;
  readonly from: ClaimStanding | null;
  readonly to: ClaimStanding;
  readonly verifiedBefore: number;
  readonly verifiedNow: number;
}
/** 마지막으로 확인한 뒤에 바뀐 것. */
export interface RecapView {
  readonly since: number;
  readonly days: number;
  readonly claims: readonly ClaimChange[];
  readonly tasks: readonly {
    readonly id: number;
    readonly title: string;
    readonly label: string;
    readonly tone: CheckTone;
    readonly claims: readonly string[];
  }[];
  readonly runs: { readonly done: number; readonly failed: number };
  readonly decisions: readonly { readonly id: number; readonly title: string; readonly result: string }[];
  readonly findings: readonly string[];
  readonly papers: number;
}
