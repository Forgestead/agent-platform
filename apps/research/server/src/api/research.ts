/**
 * 서버와 화면(`web/`)이 함께 쓰는 상수와 타입. 이 폴더(`src/api`)의 파일은 아무것도 가져오지 않는다(화면 빌드가 그대로 묶는다).
 */

/** 연구 단계(설계 5.2 `set_stage`). 차례가 곧 진행 바의 순서다. */
export const STAGES = ['TOPIC', 'LITERATURE', 'HYPOTHESIS', 'DESIGN', 'EXPERIMENT', 'ANALYSIS', 'WRITING'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABELS: Readonly<Record<Stage, string>> = {
  TOPIC: '주제',
  LITERATURE: '문헌 조사',
  HYPOTHESIS: '가설',
  DESIGN: '설계',
  EXPERIMENT: '실험',
  ANALYSIS: '분석',
  WRITING: '작성',
};

/** Claude 작업 8종(설계 5.3). */
export const JOB_KINDS = ['OVERVIEW', 'ANALYZE', 'COMPARE', 'SEARCH', 'CHAT', 'EXP_PLAN', 'EXP_RUN', 'STATUS'] as const;
export type JobKind = (typeof JOB_KINDS)[number];
export const JOB_KIND_LABELS: Readonly<Record<JobKind, string>> = {
  OVERVIEW: '개요 초안',
  ANALYZE: '논문 분석',
  COMPARE: '내 연구와 비교',
  SEARCH: '문헌 검색',
  CHAT: '대화',
  EXP_PLAN: '실험 계획',
  EXP_RUN: '실험 실행',
  STATUS: '현황 정리',
};

export const REFERENCE_STATUSES = ['NEW', 'ANALYZING', 'DONE', 'FAILED', 'LINK_ONLY'] as const;
export type ReferenceStatus = (typeof REFERENCE_STATUSES)[number];
export type AddedBy = 'USER' | 'SEARCH';

export const CANDIDATE_STATES = ['PENDING', 'ADDED', 'DISMISSED'] as const;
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

export const EXPERIMENT_STATUSES = ['PLANNED', 'APPROVED', 'RUNNING', 'DONE', 'FAILED', 'ABORTED'] as const;
export type ExperimentStatus = (typeof EXPERIMENT_STATUSES)[number];

/** 발견의 출처 종류(설계 5.2 `record_finding`): 논문, 실험, 대화. */
export const FINDING_SOURCES = ['PAPER', 'EXPERIMENT', 'CHAT'] as const;
export type FindingSource = (typeof FINDING_SOURCES)[number];

export type TodoOrigin = 'CLAUDE' | 'USER';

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
