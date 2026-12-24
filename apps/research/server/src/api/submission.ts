/** 투고 준비: 투고처와 규정, 마감까지의 일정, 양식 점검, AI 활용 기록, 투고 결과. 화면이 읽는 모양이다. */

export const VENUE_KINDS = ['conference', 'journal'] as const;
export type VenueKind = (typeof VENUE_KINDS)[number];
export const VENUE_KIND_LABELS: Readonly<Record<VenueKind, string>> = { conference: '학회', journal: '학술지' };

/** 투고처의 규정을 읽는 일의 상태. */
export type VenueReading = 'RUNNING' | 'DONE' | 'FAILED';

export const RULE_TOPICS = ['length', 'format', 'abstract', 'anonymity', 'ai', 'files', 'ethics', 'other'] as const;
export type RuleTopic = (typeof RULE_TOPICS)[number];
export const RULE_TOPIC_LABELS: Readonly<Record<RuleTopic, string>> = {
  length: '분량',
  format: '양식',
  abstract: '초록',
  anonymity: '익명 심사',
  ai: 'AI 활용',
  files: '제출 파일',
  ethics: '연구 윤리',
  other: '기타',
};

export interface VenueRule {
  readonly topic: RuleTopic;
  readonly text: string;
  /** 공고나 규정에서 그대로 옮긴 문장. */
  readonly quote: string;
  /** 그 문장이 있는 주소. 붙여 넣은 공고에서 읽었으면 빈 글. */
  readonly url: string;
}

/** 규정 가운데 서버가 직접 재는 것. 규정에 없으면 null. */
export interface VenueLimits {
  readonly maxPages: number | null;
  readonly maxWords: number | null;
  readonly abstractWords: number | null;
  /** 공백을 뺀 글자 수. */
  readonly abstractChars: number | null;
  readonly anonymous: boolean | null;
}

export const CHECK_STATES = ['bad', 'warn', 'info', 'ok'] as const;
export type CheckState = (typeof CHECK_STATES)[number];
export const CHECK_STATE_LABELS: Readonly<Record<CheckState, string>> = {
  bad: '맞지 않음',
  warn: '확인 필요',
  info: '참고',
  ok: '통과',
};

/** 양식 점검의 한 줄. `by` 는 서버가 잰 것인지, 에이전트가 읽고 판단한 것인지. */
export interface FormCheck {
  readonly by: 'server' | 'agent';
  readonly state: CheckState;
  readonly label: string;
  readonly note: string;
}

export interface FormReport {
  readonly id: number;
  readonly versionId: number;
  readonly state: VenueReading;
  readonly at: number;
  readonly checks: readonly FormCheck[];
  /** 점검한 뒤에 투고처의 규정을 다시 읽어 달라졌다. */
  readonly outdated: boolean;
}

export const SUBMISSION_RESULTS = ['ACCEPTED', 'REVISION', 'REJECTED', 'WITHDRAWN'] as const;
export type SubmissionResult = (typeof SUBMISSION_RESULTS)[number];
export const SUBMISSION_RESULT_LABELS: Readonly<Record<SubmissionResult, string>> = {
  ACCEPTED: '게재 확정',
  REVISION: '수정 요청',
  REJECTED: '게재 거절',
  WITHDRAWN: '투고 철회',
};

export interface SubmissionView {
  readonly id: number;
  readonly versionId: number;
  /** 낸 날(`2027-03-01`). */
  readonly on: string;
  readonly result: SubmissionResult | null;
  readonly decidedOn: string | null;
  readonly note: string;
  /** 넣은 심사평. 없으면 null. */
  readonly review: { readonly reading: VenueReading } | null;
}

export const STEP_IDS = ['claims', 'draft', 'trace', 'review', 'freeze', 'form', 'submit'] as const;
export type StepId = (typeof STEP_IDS)[number];
export const STEP_LABELS: Readonly<Record<StepId, string>> = {
  claims: '주장마다 근거 채우기',
  draft: '원고 초안',
  trace: '문장과 근거 확인',
  review: '모의 심사 반영',
  freeze: '투고본 확정',
  form: '양식 점검',
  submit: '제출',
};

/** 마감에서 거꾸로 놓은 단계. */
export interface ScheduleStep {
  readonly id: StepId;
  /** 이날까지(`2027-03-01`). */
  readonly by: string;
  readonly done: boolean;
  readonly late: boolean;
}

export interface VenueView {
  readonly id: number;
  readonly name: string;
  readonly url: string;
  /** 붙여 넣은 공고. */
  readonly notice: string;
  readonly kind: VenueKind | null;
  readonly reading: VenueReading;
  /** 규정을 마지막으로 읽은 시각. */
  readonly checkedAt: number | null;
  /** 읽은 지 오래돼 제출하기 전에 다시 읽어야 한다. */
  readonly stale: boolean;
  /** 마감일(`2027-03-01`). */
  readonly deadline: string | null;
  /** 마감 시각과 시간대 같은 덧붙임. */
  readonly deadlineNote: string;
  /** 직접 적은 마감일인가. */
  readonly deadlineFixed: boolean;
  /** 마감까지 남은 날. 지났으면 음수. */
  readonly daysLeft: number | null;
  readonly rules: readonly VenueRule[];
  readonly limits: VenueLimits;
  /** 읽었지만 찾지 못한 것. */
  readonly missing: readonly string[];
  /** 마지막으로 다시 읽었을 때 달라진 것. */
  readonly changes: readonly string[];
  readonly schedule: readonly ScheduleStep[];
  readonly report: FormReport | null;
  /** 최근 것부터. */
  readonly submissions: readonly SubmissionView[];
}

export interface SubmitVersion {
  readonly id: number;
  readonly no: number;
  readonly label: string;
  readonly sha: string;
  readonly at: number;
}

export interface SubmissionBoard {
  readonly venues: readonly VenueView[];
  /** 확정한 투고본. 최근 것부터. */
  readonly versions: readonly SubmitVersion[];
  /** 일정이 늦을 때 줄일 수 있는 일: 핵심 주장을 직접 받치지 않으면서 아직 하지 않은 범위 항목. */
  readonly trims: readonly { readonly id: string; readonly title: string; readonly class: string }[];
}

/** 원고의 절 하나에서 에이전트가 쓴 문장. */
export interface AiSection {
  readonly path: string;
  readonly section: string;
  readonly total: number;
  readonly byAgent: number;
}
export interface AiUseView {
  /** 이 투고본의 원고로 셌다. 확정한 투고본이 없으면 지금 원고라 null. */
  readonly versionNo: number | null;
  readonly models: readonly { readonly model: string; readonly uses: readonly string[]; readonly runs: number }[];
  readonly sections: readonly AiSection[];
  /** 모델을 기록하기 시작한 때. 그 전의 실행은 모델을 알 수 없다. */
  readonly since: number | null;
  /** 고지 문구 초안. 사람이 채울 자리는 대괄호로 남긴다. */
  readonly drafts: { readonly ko: string; readonly en: string };
}
