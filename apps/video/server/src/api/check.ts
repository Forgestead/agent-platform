import type { ItemKey } from './stage-data.ts';

/**
 * 내용 검증: 대본을 쓴 에이전트와 다른 에이전트가 대본을 노트, 자료와 대조한 결과. 화면도 이 타입을 읽으므로 같은 폴더의
 * 파일만 가져온다.
 */

/** 지적의 종류: 노트나 자료와 다르다, 근거를 찾지 못했다, 근거보다 세게 말했다. */
export const CHECK_VERDICTS = ['CONFLICT', 'UNSUPPORTED', 'OVERSTATED'] as const;
export type CheckVerdict = (typeof CHECK_VERDICTS)[number];

export const CHECK_VERDICT_LABELS: Readonly<Record<CheckVerdict, string>> = {
  CONFLICT: '자료와 다름',
  UNSUPPORTED: '근거 없음',
  OVERSTATED: '과장',
};

export interface CheckFinding {
  /** 대본이면 구성 id, 편이면 장면 id. */
  readonly item: string;
  /** 문제가 된 글(대본에 있는 그대로). */
  readonly quote: string;
  readonly verdict: CheckVerdict;
  readonly reason: string;
  /** 대조한 곳(`briefs/노트.md 2절`). 근거를 찾지 못했으면 찾아본 곳. */
  readonly source: string;
  readonly suggestion: string;
}

/** `RUNNING` 줄에 있거나 도는 중, `PASSED` 지적 없음, `FOUND` 지적 있음, `FAILED` 검증을 끝내지 못했다. */
export const CHECK_STATUSES = ['RUNNING', 'PASSED', 'FOUND', 'FAILED'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

/** 대본 버전 하나나 편 하나의 지금 내용에 대한 검증. 내용이 바뀌면 사라진다. */
export interface CheckView {
  readonly id: number;
  readonly jobId: number | null;
  readonly status: CheckStatus;
  readonly summary: string | null;
  readonly findings: readonly CheckFinding[];
  /** 앞 검증에서 나와 이 내용에 이미 반영한 지적(편을 자동으로 고쳐 썼을 때). */
  readonly fixed: readonly CheckFinding[];
  readonly error: string | null;
  readonly createdAt: number;
}

/** 지적 하나를 글 한 덩이로(고쳐 쓰는 에이전트에게 준다). */
export function findingText(f: CheckFinding): string {
  return `「${f.quote}」 ${CHECK_VERDICT_LABELS[f.verdict]}: ${f.reason} (대조한 곳: ${f.source}) 제안: ${f.suggestion}`;
}

/** 대본의 지적을 피드백의 항목 코멘트로. */
export function findingComments(findings: readonly CheckFinding[]): { readonly item: ItemKey; readonly text: string }[] {
  return findings.map((f) => ({ item: `section:${f.item}`, text: findingText(f) }));
}
