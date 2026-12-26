/** 「새 연구 시작하기」(방향 잡기, 기준 문서와 훅 만들기)의 응답 모양과 상수. 서버와 화면이 함께 쓴다. */

/** 단계: 주제 입력, 주장 고르기, 기준 문서 확인, 끝. */
export type SetupStep = 'BRIEF' | 'CLAIM' | 'DOCS' | 'DONE';

/** 연구자가 적는 출발점. 주제 말고는 비워도 된다. */
export interface SetupBrief {
  readonly topic: string;
  /** 지금까지 한 것(실험, 초안, 데이터). */
  readonly done: string;
  /** 투고처. */
  readonly venue: string;
  /** 분량과 양식. */
  readonly limits: string;
  readonly deadline: string;
  /** 투고처의 AI 활용 고지 규정. */
  readonly aiPolicy: string;
}
export const BRIEF_KEYS = ['topic', 'done', 'venue', 'limits', 'deadline', 'aiPolicy'] as const satisfies readonly (keyof SetupBrief)[];
export const BRIEF_MAX = 4000;
export const CLAIM_MIN = 10;
export const CLAIM_MAX = 500;

/** 증거 상태: 잰 값, 가정한 값, 아직 하지 않음. */
export const EVIDENCE_KINDS = ['MEASURED', 'DESIGN', 'NONE'] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
export const EVIDENCE_KIND_LABELS: Readonly<Record<EvidenceKind, string>> = { MEASURED: '실측', DESIGN: '설계값', NONE: '미수행' };

/** 지금 증거가 주장을 받치는 정도. */
export const SUPPORTS = ['STRONG', 'PARTIAL', 'NONE'] as const;
export type Support = (typeof SUPPORTS)[number];
export const SUPPORT_LABELS: Readonly<Record<Support, string>> = { STRONG: '증거 충분', PARTIAL: '증거 일부', NONE: '증거 없음' };

export interface Term {
  readonly term: string;
  readonly meaning: string;
}

export interface ClaimEvidence {
  readonly text: string;
  readonly kind: EvidenceKind;
  /** 파일 경로나 논문 주소. 없으면 빈 글. */
  readonly source: string;
}

export interface ClaimCandidate {
  readonly claim: string;
  /** 왜 이 주장을 낼 수 있는가. */
  readonly basis: string;
  readonly support: Support;
  readonly evidence: readonly ClaimEvidence[];
  /** 더 해야 하는 실험. */
  readonly missing: readonly string[];
  /** 이 주장을 고르면 감수할 것. */
  readonly risk: string;
}

/** Claude 가 낸 주장 후보(`propose_claims`). 고르는 것은 연구자다. */
export interface ClaimProposal {
  /** 지금까지 무엇을 했고 무엇을 주장하려 했는지. */
  readonly summary: string;
  readonly candidates: readonly ClaimCandidate[];
  /** 추천하는 후보의 자리(0부터). */
  readonly recommended: number;
  readonly reason: string;
  /** 고르기 전에 연구자가 답하면 후보가 달라지는 질문. */
  readonly questions: readonly string[];
  readonly terms: readonly Term[];
}

export const SCOPE_CLASSES = ['본류', '최소 처리', '후속'] as const;
export type ScopeClass = (typeof SCOPE_CLASSES)[number];
export const DIRECTIONS = ['지지', '반박', '부분', '미확정'] as const;
/** 화면에서 쓰는 말. 기준 문서에는 `DIRECTIONS` 의 말이 그대로 남는다. */
export const DIRECTION_LABELS: Readonly<Record<string, string>> = { 지지: '뒷받침', 반박: '반대', 부분: '일부만', 미확정: '아직 모름' };

/** 기준 문서의 초안(`save_direction`). `claims` 는 하위 주장 번호(1부터). */
export interface DirectionDraft {
  readonly question: string;
  readonly method: string;
  readonly contribution: string;
  readonly notClaims: readonly string[];
  readonly subclaims: readonly { readonly title: string; readonly statement: string }[];
  readonly evidence: readonly {
    readonly title: string;
    readonly claims: readonly number[];
    readonly kind: '실측' | '설계값';
    readonly direction: (typeof DIRECTIONS)[number];
    readonly value: string;
    readonly files: readonly string[];
  }[];
  readonly scope: readonly {
    readonly title: string;
    readonly class: ScopeClass;
    readonly claims: readonly number[];
    readonly reason: string;
  }[];
  readonly criteria: readonly {
    readonly title: string;
    readonly claim: number;
    readonly compare: string;
    readonly metric: string;
    readonly repeats: string;
    readonly threshold: string;
  }[];
  readonly outline: readonly { readonly section: string; readonly role: string }[];
  /** 실험 결과와 원고가 놓이는 자리(폴더는 `/` 로 끝난다). 훅이 본다. */
  readonly resultPaths: readonly string[];
  readonly paperPaths: readonly string[];
  readonly terms: readonly Term[];
}

/** 후보나 하위 주장 하나에 대한 반대쪽의 의견. `no` 는 1부터. */
export interface Objection {
  readonly no: number;
  /** 가장 약한 점. */
  readonly weakness: string;
  /** 고르거나 확정하기 전에 확인할 것. */
  readonly check: string;
}
/** 후보나 초안을 만들지 않은 에이전트의 검토. 고르는 데 참고할 뿐 막지 않는다. */
export interface SetupReview {
  /** 이 후보나 초안을 남긴 작업. 새로 만들면 검토도 새로 한다. */
  readonly of: number;
  readonly state: 'RUNNING' | 'DONE' | 'FAILED';
  readonly notes: readonly Objection[];
}

export interface SetupFile {
  readonly path: string;
  readonly text: string;
  /** 있는 파일에 덧붙이는 것(`CLAUDE.md`). `text` 는 덧붙는 부분이다. */
  readonly append: boolean;
}

/** 기준 문서를 GitHub 에 올린 상태. 올라가야 에이전트가 작업을 시작한다. */
export interface SetupPublish {
  readonly remote: string | null;
  readonly pushed: boolean;
  /** 커밋하지 않은 파일 수. 에이전트는 커밋된 파일만 본다. */
  readonly uncommitted: number;
}

export interface SetupView {
  readonly step: SetupStep;
  readonly brief: SetupBrief | null;
  readonly proposal: ClaimProposal | null;
  readonly claim: string | null;
  readonly draft: DirectionDraft | null;
  /** 지금 단계의 후보나 초안에 대한 반대 검토. */
  readonly review: SetupReview | null;
  /** 만들 파일 미리보기(초안이 있을 때). */
  readonly files: readonly SetupFile[];
  /** 지금 도는 작업의 id. */
  readonly jobId: number | null;
  /** 마지막 작업이 실패한 이유. */
  readonly error: string | null;
  /** 끝난 뒤에만. */
  readonly publish: SetupPublish | null;
}
