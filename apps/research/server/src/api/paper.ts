/** 원고: 문장마다 이은 근거, 모의 심사, 투고본. 화면이 읽는 모양이다. */

/** 문장이 하는 일. 무엇으로 받쳐야 하는지가 다르다. */
export const SENTENCE_KINDS = ['result', 'cited', 'design', 'plain'] as const;
export type SentenceKind = (typeof SENTENCE_KINDS)[number];
export const SENTENCE_KIND_LABELS: Readonly<Record<SentenceKind, string>> = {
  result: '우리 결과',
  cited: '문헌 인용',
  design: '방법과 설정',
  plain: '일반 서술',
};

/**
 * 문장 하나의 상태. OK 는 근거와 맞고, UNVERIFIED 는 맞지만 그 근거가 아직 검증되지 않았고, PROBLEM 은 근거가 없거나 다르고, STALE 은 확인한 뒤 근거가 바뀌었고, ACCEPTED 는 사람이 이유를 적고
 * 넘겼다. UNCHECKED 는 아직 보지 않았다.
 */
export const SENTENCE_STATES = ['PROBLEM', 'STALE', 'UNVERIFIED', 'UNCHECKED', 'ACCEPTED', 'OK'] as const;
export type SentenceState = (typeof SENTENCE_STATES)[number];
export const SENTENCE_STATE_LABELS: Readonly<Record<SentenceState, string>> = {
  PROBLEM: '문제 있음',
  STALE: '근거가 바뀜',
  UNVERIFIED: '근거 검증 전',
  UNCHECKED: '확인 전',
  ACCEPTED: '직접 확인',
  OK: '근거 확인',
};

/** 인용한 문장이 기댄 원문. */
export interface SentenceSource {
  readonly referenceId: number;
  readonly title: string;
  readonly quote: string;
  readonly page: number | null;
}

export interface SentenceView {
  /** 문장의 지문. 문장이 바뀌면 달라진다. */
  readonly digest: string;
  readonly path: string;
  readonly line: number;
  readonly section: string;
  readonly text: string;
  readonly state: SentenceState;
  readonly kind: SentenceKind | null;
  /** 근거 행렬 항목의 ID. */
  readonly evidence: readonly string[];
  readonly sources: readonly SentenceSource[];
  /** 어떻게 맞는지, 또는 무엇이 문제인지. */
  readonly note: string;
  /** 어떻게 고치면 되는가. */
  readonly request: string;
  /** 사람이 넘긴 이유. */
  readonly accepted: string | null;
}

export const PASS_KINDS = ['trace', 'review'] as const;
export type PassKind = (typeof PASS_KINDS)[number];
export type PassState = 'RUNNING' | 'DONE' | 'FAILED';

/** 원고가 빠뜨린 것(불리한 결과, 실패한 시도, 시도 횟수). */
export interface Omission {
  readonly what: string;
  readonly why: string;
  readonly where: string;
}
export interface TraceResult {
  readonly total: number;
  /** 이번에 새로 본 문장. */
  readonly checked: number;
  readonly problems: number;
  /** 끝내지 못해 남은 문장. */
  readonly left: number;
  /** 지난 점검이 찾았고 아직 원고에 없는 것도 든다. */
  readonly omissions: readonly Omission[];
  /** 지난 점검이 찾은 것 가운데 이번에 내린 것. 0.35.2 앞의 기록에는 없다. */
  readonly settled?: readonly { readonly what: string; readonly reason: string }[];
}

export const SEVERITIES = ['critical', 'major', 'minor'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_LABELS: Readonly<Record<Severity, string>> = { critical: '치명적', major: '중요', minor: '사소' };
export const RECOMMENDATIONS = ['accept', 'minor', 'major', 'reject'] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];
export const RECOMMENDATION_LABELS: Readonly<Record<Recommendation, string>> = {
  accept: '게재 가능',
  minor: '조금 고치면 게재 가능',
  major: '크게 고쳐야 함',
  reject: '게재 어려움',
};
export interface ReviewPoint {
  readonly severity: Severity;
  readonly where: string;
  readonly point: string;
  readonly suggestion: string;
}
export interface ReviewResult {
  readonly summary: string;
  readonly strengths: readonly string[];
  readonly points: readonly ReviewPoint[];
  readonly questions: readonly string[];
  readonly recommendation: Recommendation;
}

interface PassView {
  readonly id: number;
  readonly state: PassState;
  readonly at: number;
  readonly endedAt: number | null;
  /** 지금 원고를 본 것인가. */
  readonly current: boolean;
}
export interface TraceView extends PassView {
  readonly result: TraceResult | null;
}
export interface ReviewView extends PassView {
  readonly result: ReviewResult | null;
}

/** 확정한 투고본. 내용은 연구 저장소의 그 커밋에 있다. */
export interface PaperVersionView {
  readonly id: number;
  readonly no: number;
  readonly label: string;
  readonly sha: string;
  readonly files: readonly string[];
  readonly at: number;
  /** 지금 원고와 같은가. */
  readonly current: boolean;
}

/** 원고가 다루지 않은, 검증된 반박 근거. */
export interface MissingEvidence {
  readonly id: string;
  readonly title: string;
  readonly accepted: string | null;
}

export interface PaperView {
  /** 원고를 두는 자리(`governance/paths.json` 의 `paper`). */
  readonly places: readonly string[];
  readonly files: readonly string[];
  /** 지금 원고의 지문. 확정할 때 그대로인지 본다. */
  readonly digest: string;
  readonly sentences: readonly SentenceView[];
  /** 원고로 보지 않은 절(참고문헌 뒤의 작업 메모). 원고 파일에는 남아 있으므로 투고하기 전에 옮겨야 한다. */
  readonly leftOut: readonly string[];
  readonly counts: Readonly<Record<SentenceState, number>>;
  readonly missing: readonly MissingEvidence[];
  readonly trace: TraceView | null;
  readonly review: ReviewView | null;
  readonly versions: readonly PaperVersionView[];
  /** 투고본으로 확정하지 못하는 까닭. 비면 확정할 수 있다. */
  readonly blockers: readonly string[];
}
