/**
 * 서버와 화면(`web/`)이 함께 쓰는 상수와 타입. 이 폴더(`src/api`)의 파일은 아무것도 가져오지 않는다(화면 빌드가 그대로 묶는다).
 */

/** 연구 단계(설계 5.2 `set_stage`). 차례가 곧 진행 바의 순서다. */
export const STAGES = ['TOPIC', 'LITERATURE', 'HYPOTHESIS', 'DESIGN', 'EXPERIMENT', 'ANALYSIS', 'WRITING', 'SUBMISSION', 'REVIEW'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABELS: Readonly<Record<Stage, string>> = {
  TOPIC: '주제',
  LITERATURE: '문헌 조사',
  HYPOTHESIS: '가설',
  DESIGN: '설계',
  EXPERIMENT: '실험',
  ANALYSIS: '분석',
  WRITING: '작성',
  SUBMISSION: '투고',
  REVIEW: '심사',
};

/**
 * Claude 작업 종류(설계 5.3). 대화는 차례마다 고르는 두 모드: `CHAT_RUN`(실행: 셸, 웹 없음), `CHAT`(웹: 웹 도구, 셸 없음).
 * `CLAIMS`, `DIRECTION` 은 「새 연구 시작하기」의 두 단계다(`setup/`).
 */
export const JOB_KINDS = [
  'OVERVIEW',
  'ANALYZE',
  'COMPARE',
  'VERIFY',
  'CLAIM_CHECK',
  'SEARCH',
  'CHAT',
  'CHAT_RUN',
  'EXP_PLAN',
  'EXP_RUN',
  'EXP_VERIFY',
  'STATUS',
  'CLAIMS',
  'DIRECTION',
] as const;
export type JobKind = (typeof JOB_KINDS)[number];
/** 대화 작업 두 종류(같은 프로젝트 대화 세션을 이어 쓴다). */
/** 새 논문 자동 검색의 키워드 상한(서버와 화면이 함께 쓴다). */
export const WATCH_KEYWORDS = 10;
export const WATCH_KEYWORD_CHARS = 100;

export const CHAT_KINDS = ['CHAT', 'CHAT_RUN'] as const satisfies readonly JobKind[];
/** 「새 연구 시작하기」의 작업. 프로젝트의 세션 하나를 이어 쓴다. */
export const SETUP_KINDS = ['CLAIMS', 'DIRECTION'] as const satisfies readonly JobKind[];
export type SetupKind = (typeof SETUP_KINDS)[number];
/** 대화 입력에서 고르는 모드: RUN = 「실행」(`CHAT_RUN`), WEB = 「웹」(`CHAT`). */
export const CHAT_MODES = ['RUN', 'WEB'] as const;
export type ChatMode = (typeof CHAT_MODES)[number];
/** 모드 -> 작업 종류. */
export const CHAT_MODE_KINDS: Readonly<Record<ChatMode, (typeof CHAT_KINDS)[number]>> = { RUN: 'CHAT_RUN', WEB: 'CHAT' };
/** Windows 에서 대화의 「실행」을 받지 않는 이유(화면과 API 응답에 그대로 보인다). */
export const CHAT_RUN_WINDOWS_REASON =
  'Windows에서는 대화의 「실행」을 쓸 수 없습니다. 셸 명령을 가둘 샌드박스가 없습니다. 「웹」은 됩니다.';
export const JOB_KIND_LABELS: Readonly<Record<JobKind, string>> = {
  OVERVIEW: '개요 초안',
  ANALYZE: '논문 분석',
  COMPARE: '내 연구와 비교',
  VERIFY: '원문 검증',
  CLAIM_CHECK: '방향 점검',
  SEARCH: '문헌 검색',
  CHAT: '대화(웹)',
  CHAT_RUN: '대화(실행)',
  EXP_PLAN: '실험 계획',
  EXP_RUN: '실험 실행',
  EXP_VERIFY: '실험 검증',
  STATUS: '현황 정리',
  CLAIMS: '주장 후보',
  DIRECTION: '기준 문서 초안',
};

/** 작업 종류 라벨. 연구 작업 밖(하네스 작업 등)은 그대로 보인다. */
export function jobKindLabel(kind: string): string {
  return (JOB_KIND_LABELS as Readonly<Record<string, string>>)[kind] ?? HARNESS_KIND_LABELS[kind] ?? kind;
}
/** 하네스 작업 라벨(`api/harness.ts` 의 HARNESS_JOB_LABELS 와 같다. 이 파일은 아무것도 가져오지 않는다). */
const HARNESS_KIND_LABELS: Readonly<Record<string, string>> = {
  H_MANAGER: 'Manager',
  H_WORK: '연구 작업',
  H_VERIFY: '검증',
  H_AUDIT: '진행 점검',
  H_PAPER: '원고 점검',
  H_SUBMIT: '투고 준비',
  H_REPLY: '심사 대응',
  H_OBJECT: '반대 검토',
};

/** 연구를 닫은 까닭. 닫으면 읽을 수만 있고, 기록은 그대로 남는다. */
export const CLOSE_REASONS = ['SUBMITTED', 'DROPPED'] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];
export const CLOSE_LABELS: Readonly<Record<CloseReason, string>> = { SUBMITTED: '투고 완료', DROPPED: '그만둠' };
export interface Closed {
  readonly as: CloseReason;
  readonly note: string;
  readonly at: number;
}

export const REFERENCE_STATUSES = ['NEW', 'ANALYZING', 'DONE', 'FAILED', 'LINK_ONLY'] as const;
export type ReferenceStatus = (typeof REFERENCE_STATUSES)[number];
export const REFERENCE_STATUS_LABELS: Readonly<Record<ReferenceStatus, string>> = {
  NEW: '분석 대기',
  ANALYZING: '분석 중',
  DONE: '분석 완료',
  FAILED: '분석 실패',
  LINK_ONLY: '링크만',
};
export type AddedBy = 'USER' | 'SEARCH';

/** `ADDING` 은 「추가」가 PDF 를 받는 동안(동시에 두 번 추가하지 않게 먼저 잡는다). */
export const CANDIDATE_STATES = ['PENDING', 'ADDING', 'ADDED', 'DISMISSED'] as const;
export type CandidateState = (typeof CANDIDATE_STATES)[number];

/** 비교 관계(설계 5.2 `save_comparison`): 같은 문제, 같은 방법, 기반 연구, 경쟁 연구, 배경. */
export const RELATIONS = ['SAME_PROBLEM', 'SAME_METHOD', 'FOUNDATION', 'COMPETING', 'BACKGROUND'] as const;
export type Relation = (typeof RELATIONS)[number];
export const RELATION_LABELS: Readonly<Record<Relation, string>> = {
  SAME_PROBLEM: '같은 문제',
  SAME_METHOD: '같은 방법',
  FOUNDATION: '기반 연구',
  COMPETING: '경쟁 연구',
  BACKGROUND: '배경',
};

/** 비교 기준(내 연구의 핵심 요소) 하나를 그 문헌이 다루는 정도(`save_comparison` 의 coverage). */
export const COVERAGES = ['FULL', 'PARTIAL', 'NONE'] as const;
export type Coverage = (typeof COVERAGES)[number];
export const COVERAGE_LABELS: Readonly<Record<Coverage, string>> = { FULL: '다룸', PARTIAL: '일부 다룸', NONE: '다루지 않음' };

/** 내 연구의 핵심 요소 하나. 문헌마다 이것을 다루는지 견주어 비교표의 열이 된다. */
export interface CompareAxis {
  readonly name: string;
  readonly description: string;
}
export interface AxisCoverage {
  readonly axis: string;
  readonly level: Coverage;
}

/** 무엇을 읽고 비교했나: 분석한 원문, 또는 PDF 를 받지 못해 초록 요약만. */
export type CompareBasis = 'FULL_TEXT' | 'ABSTRACT';

/** 이 값부터 「겹침 주의」로 보인다(1~5). */
export const OVERLAP_ALERT = 4;

/** 논문 한 편이 내 주장 하나에 갖는 뜻. */
export const STANCES = ['SUPPORTS', 'CONTRADICTS', 'OVERLAPS'] as const;
export type Stance = (typeof STANCES)[number];
export const STANCE_LABELS: Readonly<Record<Stance, string>> = { SUPPORTS: '뒷받침', CONTRADICTS: '어긋남', OVERLAPS: '겹침' };

/** 검증이 고친 뜻. 고친 해석이 그 주장의 근거가 되지 않으면 `NONE`. */
export const CORRECTED_STANCES = [...STANCES, 'NONE'] as const;
export type CorrectedStance = (typeof CORRECTED_STANCES)[number];

/** 다른 Claude 가 원문 PDF 와 견준 결과. */
export type CheckVerdict = 'CONFIRMED' | 'DIFFERS';

/** 비교하며 남긴 근거 하나. 검증이 고친 해석을 더해도 처음 판단(`point`)은 그대로 둔다. */
export interface Evidence {
  /** 그 비교 안의 번호: `E1`. */
  readonly id: string;
  readonly stance: Stance;
  /** 내 연구의 주장. 기준 문서가 있으면 그 ID(`H1`), 없으면 짧은 이름. 0.22.0 전 기록은 null. */
  readonly claim: string | null;
  readonly point: string;
  /** 원문 문장 그대로와 PDF 의 쪽. 초록만 봤거나 0.22.0 전 기록이면 null. */
  readonly quote: string | null;
  readonly page: number | null;
  readonly verdict: CheckVerdict | null;
  /** `DIFFERS` 일 때 원문대로 고친 해석. */
  readonly correction: string | null;
  /** `DIFFERS` 일 때 고친 해석이 내 주장에 갖는 뜻. `NONE` 은 근거가 되지 않는다. 0.24.1 전 검증에는 없다. */
  readonly correctedStance?: CorrectedStance;
}

/** 겹침 정도의 검증. `overlap` 은 검증한 Claude 가 매긴 값. */
export interface OverlapCheck {
  readonly verdict: CheckVerdict;
  readonly overlap: number;
  readonly note: string;
}

/** 화면에 보이는 검증 상태. */
export const CHECK_STATES = ['CONFIRMED', 'DIFFERS', 'PENDING', 'NO_SOURCE'] as const;
export type CheckState = (typeof CHECK_STATES)[number];
export const CHECK_STATE_LABELS: Readonly<Record<CheckState, string>> = {
  CONFIRMED: '확인됨',
  DIFFERS: '해석이 다름',
  PENDING: '확인 전',
  NO_SOURCE: '원문 없음',
};

/** 「뒷받침」, 검증이 뜻을 바꿨으면 「뒷받침 → 어긋남」. */
export function stanceText(e: Pick<Evidence, 'stance' | 'correctedStance'> & { readonly state: CheckState }): string {
  const to = e.state === 'DIFFERS' ? e.correctedStance : undefined;
  const from = STANCE_LABELS[e.stance];
  return to === undefined || to === e.stance ? from : `${from} → ${to === 'NONE' ? '근거 아님' : STANCE_LABELS[to]}`;
}

/** 「방향 점검」이 주장마다 매기는 처지. */
export const STANDINGS = ['BACKED', 'CONTESTED', 'OVERLAPPED', 'OPEN'] as const;
export type Standing = (typeof STANDINGS)[number];
export const STANDING_LABELS: Readonly<Record<Standing, string>> = {
  BACKED: '뒷받침됨',
  CONTESTED: '어긋나는 연구 있음',
  OVERLAPPED: '차별점 약함',
  OPEN: '관련 연구 부족',
};

/** 그 상태로 두려면 있어야 하는 확인된 기록. */
export const STANDING_NEEDS: Readonly<Record<Standing, Stance | null>> = {
  BACKED: 'SUPPORTS',
  CONTESTED: 'CONTRADICTS',
  OVERLAPPED: 'OVERLAPS',
  OPEN: null,
};

/** 제안을 잇는 길: 새 실험 창, 작업으로 진행하기. 둘 다 사람이 눌러야 시작된다. */
export const PROPOSAL_ROUTES = ['EXPERIMENT', 'TEAM'] as const;
export type ProposalRoute = (typeof PROPOSAL_ROUTES)[number];

/** 주장 하나의 점검(`save_claim_check`). */
export interface ClaimAssessment {
  readonly claim: string;
  /** 코드(H1)를 모르는 사람도 알아보는 이름과 한 줄 뜻. 0.37.0 앞의 점검에는 없다. */
  readonly name?: string;
  readonly meaning?: string;
  readonly standing: Standing;
  readonly summary: string;
  /** 판단에 쓴 참고 문헌 id. */
  readonly referenceIds: readonly number[];
  readonly proposal: { readonly title: string; readonly brief: string; readonly route: ProposalRoute } | null;
}

/** 판단에 꼭 필요한 근거 하나. `bar` 는 크기를 견줄 수 있는 값(%)일 때만 있고, 막대로 그린다. */
export interface AskFact {
  readonly label: string;
  readonly value: string;
  readonly bar: number | null;
  readonly note: string | null;
}
export interface AskOption {
  readonly label: string;
  /** 고르면 달라지는 것. */
  readonly effect: string;
  /** 고르면 에이전트가 할 일. 할 것이 없으면 null. */
  readonly work: string | null;
}
/** 연구자가 정할 것 하나. 질문, 추천과 이유, 근거 두세 개, 선택지만 짧게 적고 나머지는 `detail` 에 둔다. */
export interface Ask {
  readonly id: string;
  readonly stage: Stage;
  readonly claims: readonly string[];
  readonly question: string;
  /** 지금 알게 된 것 한 줄. */
  readonly finding: string;
  /** 추천하는 선택지의 번호. 추천할 만한 근거가 없으면 null. */
  readonly recommend: number | null;
  readonly why: string;
  readonly facts: readonly AskFact[];
  readonly options: readonly AskOption[];
  readonly detail: string;
  /** 연구자가 고른 것. 정하기 전이면 null. */
  readonly answer: { readonly choice: number; readonly at: number } | null;
}
export interface ClaimName {
  readonly name: string;
  readonly meaning: string;
}

/** 프로젝트에 하나 남는 마지막 점검. */
export interface ClaimCheck {
  readonly items: readonly ClaimAssessment[];
  /** 0.37.0 앞의 점검에는 없다. */
  readonly asks?: readonly Ask[];
  /** 사람이 고친 주장의 이름. 다시 점검해도 지킨다. */
  readonly names?: Readonly<Record<string, ClaimName>>;
  readonly checkedAt: number;
  /** 점검할 때 비교되어 있던 논문 수. */
  readonly compared: number;
}

/** 실험 계획이 참고한 논문(`propose_experiment`). 제목은 그때의 것을 적어 둔다. */
export interface PlanPaper {
  readonly referenceId: number;
  readonly title: string;
  readonly reason: string;
}

/** 「선행연구 찾기」 한 번의 단계. 찾기 -> 서재에 추가 -> 분석 -> 비교 -> 원문 검증. */
export const LITERATURE_RUN_STATES = ['FINDING', 'ADDING', 'ANALYZING', 'COMPARING', 'VERIFYING', 'DONE', 'FAILED', 'STOPPED'] as const;
export type LiteratureRunState = (typeof LITERATURE_RUN_STATES)[number];

export const EXPERIMENT_STATUSES = ['PLANNED', 'APPROVED', 'RUNNING', 'DONE', 'FAILED', 'ABORTED'] as const;
export type ExperimentStatus = (typeof EXPERIMENT_STATUSES)[number];
export const EXPERIMENT_STATUS_LABELS: Readonly<Record<ExperimentStatus, string>> = {
  PLANNED: '계획',
  APPROVED: '승인됨',
  RUNNING: '실행 중',
  DONE: '완료',
  FAILED: '실패',
  ABORTED: '중단',
};

/** 가설 판정(0.7.0): 끝난 실험이 가설을 지지했나, 반박했나, 불확실한가. 실행 성공(SUCCESS/FAILURE)과 따로 본다. */
export const VERDICTS = ['SUPPORTED', 'REFUTED', 'INCONCLUSIVE'] as const;
export type Verdict = (typeof VERDICTS)[number];
export const VERDICT_LABELS: Readonly<Record<Verdict, string>> = {
  SUPPORTED: '예상대로',
  REFUTED: '예상과 다름',
  INCONCLUSIVE: '불확실',
};

/** 판정을 누가 남겼나: Claude(결과 기록) 또는 사람(실험 상세에서 고침). */
export type VerdictBy = 'CLAUDE' | 'USER';

/** 검증 에이전트가 다시 계산한 지표 하나. 계산하지 못했으면 `mine` 이 null. */
export interface CheckedMetric {
  readonly name: string;
  readonly unit: string | null;
  readonly mine: number | null;
  readonly theirs: number;
  readonly how: string;
}
/**
 * 직접 실행한 실험의 독립 검증. 실행한 세션과 다른 세션이 기록된 값과 결론을 보지 않고 결과 파일에서 다시 계산한다.
 * PENDING 은 줄에 있거나 도는 중, BLOCKED 는 계산할 수 없었거나 검증이 끝나지 못한 것.
 */
export interface ExperimentCheck {
  readonly state: 'PENDING' | 'DONE' | 'BLOCKED';
  readonly metrics: readonly CheckedMetric[];
  readonly verdict: Verdict | null;
  readonly note: string;
  readonly at: number;
}

/** 결과를 다시 내는 데 필요한 것(`record_experiment_result` 의 Claude 입력). */
export interface Reproduction {
  /** 결과를 처음부터 다시 내는 명령(실험 폴더에서 차례로). */
  readonly commands: readonly string[];
  /** 언어, 패키지, 데이터의 판(예: `python 3.11.6`, `numpy 1.26.4`). */
  readonly environment: readonly string[];
  /** 난수 시드. 없으면 null. */
  readonly seed: string | null;
}

/** 서버가 실행을 시작할 때 잰 실행 환경(Claude 입력이 아니다). */
export interface RunInfo {
  /** 프로젝트 폴더의 git 커밋(짧은 꼴 아님). git 저장소가 아니거나 못 읽으면 null. */
  readonly gitCommit: string | null;
  /** 추적하는 파일에 커밋하지 않은 변경이 있었나. 모르면 null. */
  readonly gitDirty: boolean | null;
  /** 운영체제와 CPU(예: `darwin arm64`). */
  readonly platform: string;
}

/**
 * 발견의 출처 종류: 논문, 실험, 대화(Claude 가 `record_finding` 으로), 직접(사람이 현황에서 적은 것, 0.8.0),
 * 에이전트(검증을 통과해 반영된 작업, 0.20.0. 서버만 남긴다).
 */
export const FINDING_SOURCES = ['PAPER', 'EXPERIMENT', 'CHAT', 'USER', 'TASK'] as const;
export type FindingSource = (typeof FINDING_SOURCES)[number];
export const FINDING_SOURCE_LABELS: Readonly<Record<FindingSource, string>> = {
  PAPER: '논문',
  EXPERIMENT: '실험',
  CHAT: '대화',
  USER: '직접',
  TASK: '검증한 작업',
};
/** Claude 가 `record_finding` 으로 고를 수 있는 출처(직접은 사람만, 에이전트는 서버만 적는다). */
export const CLAUDE_FINDING_SOURCES = ['PAPER', 'EXPERIMENT', 'CHAT'] as const satisfies readonly FindingSource[];

/** 사람이 직접 적는 발견 한 줄과 메모(참고 문헌, 실험)의 최대 글자 수. 서버와 화면이 함께 쓴다. */
export const FINDING_MAX = 300;
export const MEMO_MAX = 4000;

export type TodoOrigin = 'CLAUDE' | 'USER';

/** 맞춤 도구 이름(접두 `mcp__research__` 를 뗀 것) -> 「이번에 남긴 기록」 칩 이름. */
export const RECORD_LABELS: Readonly<Record<string, string>> = {
  save_paper_analysis: '논문 분석',
  save_comparison: '비교',
  save_positioning: '차별점',
  set_comparison_axes: '비교 기준',
  add_candidate: '후보',
  propose_experiment: '실험 계획',
  record_experiment_result: '실험 결과',
  record_finding: '발견',
  add_todo: '할 일',
  set_stage: '단계',
  propose_claims: '주장 후보',
  save_direction: '기준 문서 초안',
  start_work: '이어서 할 일',
  record_decision: '결정',
  save_verification: '원문 검증',
  save_claim_check: '방향 점검',
  save_experiment_check: '실험 검증',
};

/** `EXP_RUN` 샌드박스의 기본 허용 도메인(설계 5.3). 프로젝트 설정에서 고친다. */
export const DEFAULT_ALLOWED_DOMAINS: readonly string[] = [
  'pypi.org',
  'files.pythonhosted.org',
  'github.com',
  'objects.githubusercontent.com',
  'huggingface.co',
  'cdn-lfs.huggingface.co',
  'arxiv.org',
];

/** 논문 분석 기록(`save_paper_analysis` 가 남긴 것). */
export interface PaperAnalysis {
  readonly problem: string;
  readonly method: string;
  readonly data: string;
  readonly results: string;
  readonly metrics: readonly { readonly name: string; readonly value: string }[];
  readonly limitations: string;
  readonly keywords: readonly string[];
}

/** 실험 계획(`propose_experiment`). */
export interface ExperimentPlan {
  readonly steps: readonly string[];
  readonly commands: readonly string[];
  readonly metrics: readonly string[];
  readonly estimatedMinutes: number;
}

export interface MetricValue {
  readonly name: string;
  readonly value: number;
  readonly unit: string | null;
}

/** 프로젝트의 「차별점, 공백」 카드(`save_positioning`). */
export interface Positioning {
  readonly differentiators: readonly string[];
  readonly gaps: readonly string[];
}

/** PDF 한 쪽에서 뽑은 본문(Markdown). 쪽 번호는 PDF 파일의 쪽이다(첫 쪽이 1, 인쇄된 번호가 아니다). */
export interface PaperPage {
  readonly page: number;
  readonly text: string;
  /** 표가 있는 쪽. 칸의 경계가 사라져 값은 PDF 로 봐야 한다. */
  readonly table: boolean;
  /** 수식이 있는 쪽. 첨자와 분수가 흩어져 PDF 로 봐야 한다. */
  readonly math: boolean;
}
