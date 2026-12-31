/**
 * 영상 검증: 영상을 찍기 전에 장면마다 정지 화면을 뽑아, 화면을 짠 에이전트와 다른 에이전트가 본 결과. 이름표의 겹침과 소리는
 * 프로그램이 잰다. 화면도 이 타입을 읽으므로 같은 폴더의 파일만 가져온다.
 */

export const REVIEW_KINDS = ['OVERLAP', 'CUT', 'UNREADABLE', 'MISMATCH', 'SILENCE', 'LEVEL'] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];
/** 에이전트가 고르는 종류. 소리는 프로그램만 잰다. */
export const SEEN_KINDS = ['OVERLAP', 'CUT', 'UNREADABLE', 'MISMATCH'] as const satisfies readonly ReviewKind[];

export const REVIEW_KIND_LABELS: Readonly<Record<ReviewKind, string>> = {
  OVERLAP: '겹침',
  CUT: '잘림',
  UNREADABLE: '읽기 어려움',
  MISMATCH: '말과 다름',
  SILENCE: '긴 침묵',
  LEVEL: '소리 크기',
};

export interface ReviewFinding {
  /** 장면 id. 영상 전체의 소리면 null. */
  readonly scene: string | null;
  /** 박자(1부터). 장면이나 영상 전체면 null. */
  readonly beat: number | null;
  readonly kind: ReviewKind;
  readonly reason: string;
  readonly suggestion: string;
  /** 문제가 보이는 정지 화면(편 폴더 기준). 소리면 null. */
  readonly still: string | null;
}

/** 재미와 빠르기에 대한 의견. 취향이 갈려 저절로 고치지 않는다. */
export interface ReviewOpinion {
  readonly scene: string | null;
  readonly text: string;
}

/**
 * `RUNNING` 줄에 있거나 도는 중, `FIXING` 지적을 반영하는 중, `PASSED` 지적 없음, `FOUND` 지적이 남았다,
 * `ACCEPTED` 남은 지적을 사람이 그대로 두기로 했다, `FAILED` 검증을 끝내지 못했다.
 */
export const REVIEW_STATUSES = ['RUNNING', 'FIXING', 'PASSED', 'FOUND', 'ACCEPTED', 'FAILED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export interface ReviewView {
  readonly id: number;
  readonly jobId: number | null;
  readonly status: ReviewStatus;
  readonly summary: string | null;
  /** `still` 은 그림 주소다. */
  readonly findings: readonly ReviewFinding[];
  readonly opinions: readonly ReviewOpinion[];
  /** 이 화면에 이미 반영한 지적. 정지 화면은 새로 찍으며 지웠다. */
  readonly fixed: readonly ReviewFinding[];
  readonly error: string | null;
  readonly createdAt: number;
}

/** 저절로 반영하는 횟수. */
export const REVIEW_FIXES_MAX = 2;

/** 화면 설계를 고쳐 풀 수 있는 지적인가. 목소리의 크기는 설계에 없다. */
export function fixable(f: ReviewFinding): boolean {
  return f.kind !== 'LEVEL';
}

/** 사람이 봐야 하는 영상 검증. */
export function reviewWaits(status: ReviewStatus | null): boolean {
  return status === 'FOUND' || status === 'FAILED';
}
