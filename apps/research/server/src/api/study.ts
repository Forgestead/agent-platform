import type { CheckTone, ClaimChange, ClaimStanding, ClaimStatus } from './harness.ts';

/** 오래 가는 연구의 기억: 결정 기록, 연구 지도, 일지, 시도, 백업. 화면과 폰이 읽는 모양이다. */

/** 어디서 정했는가. 승인 카드만 사람이 정한 것으로 본다. */
export const DECISION_SOURCES = ['approval', 'manager', 'task', 'chat'] as const;
export type DecisionSource = (typeof DECISION_SOURCES)[number];
export const DECISION_SOURCE_LABELS: Readonly<Record<DecisionSource, string>> = {
  approval: '직접 결정',
  manager: '에이전트 결정',
  task: '검증된 작업',
  chat: '대화',
};

/** 고르지 않은 길. */
export interface Alternative {
  readonly text: string;
  /** 버린 까닭이나 골랐을 때의 뜻. */
  readonly why: string;
}

export interface DecisionView {
  readonly id: number;
  readonly title: string;
  /** 고른 것. */
  readonly outcome: string;
  readonly reason: string;
  readonly alternatives: readonly Alternative[];
  readonly claims: readonly string[];
  readonly source: DecisionSource;
  readonly sourceLabel: string;
  readonly approvalId: number | null;
  readonly taskId: number | null;
  /** 이 결정을 뒤집은 결정. 없으면 지금도 유효하다. */
  readonly replacedBy: number | null;
  readonly at: number;
}

export interface MapEvidence {
  readonly id: string;
  readonly title: string;
  readonly direction: string;
  readonly verified: boolean;
  /** 근거가 되는 자료(문서의 「근거」 칸). */
  readonly source: string;
}
export interface MapTask {
  readonly id: number;
  readonly title: string;
  readonly label: string;
  readonly tone: CheckTone;
}
/** 주장 하나와 그것에 이어진 것 전부. */
export interface MapClaim extends ClaimStatus {
  readonly criteriaTitles: readonly { readonly id: string; readonly title: string; readonly confirmed: boolean }[];
  readonly evidence: readonly MapEvidence[];
  readonly tasks: readonly MapTask[];
  /** 이 주장에 이어진 문헌 수. */
  readonly papers: { readonly support: number; readonly refute: number; readonly overlap: number };
  readonly decisions: readonly { readonly id: number; readonly title: string }[];
  /** 비어 있는 곳. */
  readonly gaps: readonly string[];
}
export interface ResearchMap {
  readonly core: string | null;
  readonly claims: readonly MapClaim[];
  /** 어느 주장에도 닿지 않은 근거. */
  readonly loose: readonly MapEvidence[];
}

export const JOURNAL_KINDS = ['claim', 'decision', 'task', 'experiment', 'audit', 'paper', 'finding'] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];
export const JOURNAL_KIND_LABELS: Readonly<Record<JournalKind, string>> = {
  claim: '주장',
  decision: '결정',
  task: '작업',
  experiment: '실험',
  audit: '점검',
  paper: '원고',
  finding: '발견',
};
export interface JournalEntry {
  readonly kind: JournalKind;
  readonly at: number;
  readonly title: string;
  readonly detail: string;
  readonly tone: CheckTone;
  readonly claims: readonly string[];
  /** 누르면 여는 것. */
  readonly taskId: number | null;
  readonly experimentId: number | null;
  readonly runId: number | null;
  readonly decision: DecisionView | null;
}
/** 한 달을 센 것. */
export interface MonthSummary {
  /** `2026-12`(이 PC 의 시각). */
  readonly month: string;
  readonly claims: readonly ClaimChange[];
  readonly decisions: number;
  readonly tasks: { readonly verified: number; readonly dropped: number };
  readonly experiments: { readonly done: number; readonly failed: number };
  readonly papers: number;
  readonly findings: number;
}
export interface JournalView {
  /** 기록이 있는 달(최근 것부터). */
  readonly months: readonly string[];
  readonly summary: MonthSummary;
  readonly entries: readonly JournalEntry[];
}

/** 실험을 한 번 시도한 것. 실패하거나 중단한 것도 뺀 적 없이 모두 있다. */
export interface AttemptView {
  readonly key: string;
  /** 같은 실험끼리 묶는 이름(실험 프로필이나 「직접 실행」). */
  readonly group: string;
  readonly title: string;
  readonly at: number;
  readonly claims: readonly string[];
  readonly judge: boolean;
  readonly result: 'verified' | 'done' | 'failed' | 'open';
  readonly label: string;
  readonly disturbed: boolean;
  readonly runId: number | null;
  readonly experimentId: number | null;
}
export interface AttemptsView {
  readonly items: readonly AttemptView[];
  readonly claims: readonly { readonly id: string; readonly title: string; readonly standing: ClaimStanding }[];
}

export interface BackupView {
  readonly folder: string;
  /** 최근 것부터. */
  readonly files: readonly { readonly name: string; readonly at: number; readonly bytes: number }[];
  readonly error: string | null;
}
