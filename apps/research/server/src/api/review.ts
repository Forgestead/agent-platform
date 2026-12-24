import type { TaskProgress } from './harness.ts';

/** 심사 대응: 심사평을 의견마다 나누고, 맡긴 작업, 고친 문장, 답변을 잇는다. 화면이 읽는 모양이다. */

export const COMMENT_NEEDS = ['change', 'explain'] as const;
/** change: 원고나 실험을 고쳐야 한다. explain: 답변으로 설명하면 된다. */
export type CommentNeed = (typeof COMMENT_NEEDS)[number];

export const COMMENT_STATES = ['OPEN', 'WORKING', 'READY', 'ANSWERED', 'CONFIRMED'] as const;
export type CommentState = (typeof COMMENT_STATES)[number];
export const COMMENT_STATE_LABELS: Readonly<Record<CommentState, string>> = {
  OPEN: '작업 전',
  WORKING: '작업 중',
  READY: '답변 전',
  ANSWERED: '답변 초안',
  CONFIRMED: '확인함',
};

/** 낸 투고본에 없던 문장. 답변이 고친 곳으로 가리킨다. */
export interface ChangedSentence {
  readonly path: string;
  readonly section: string;
  readonly line: number;
  readonly text: string;
  readonly digest: string;
}

export interface CommentView {
  readonly id: number;
  readonly no: number;
  /** 심사평에 적힌 이름(`심사자 1`, `편집위원장`). */
  readonly reviewer: string;
  /** 심사평의 문장 그대로. */
  readonly quote: string;
  /** 무엇을 해 달라는 말인지 한 줄. */
  readonly ask: string;
  readonly major: boolean;
  readonly need: CommentNeed;
  readonly state: CommentState;
  readonly tasks: readonly { readonly id: number; readonly title: string; readonly progress: TaskProgress }[];
  readonly answer: string;
  readonly changes: readonly ChangedSentence[];
  /** 답변을 쓴 뒤 고친 곳의 문장이 다시 바뀌었다. */
  readonly stale: boolean;
  /** 답변을 다 쓰지 못한 이유. */
  readonly left: string;
  /** 답변에 있지만 원고와 검증된 근거에서 찾지 못한 수. */
  readonly unknown: readonly string[];
}

export type LetterState = 'RUNNING' | 'DONE' | 'FAILED';

export interface ReviewBoard {
  readonly submissionId: number;
  readonly letter: string;
  /** 심사평을 의견으로 나누는 일의 상태. 심사평이 없으면 null. */
  readonly reading: LetterState | null;
  /** 답변 초안을 쓰는 일의 상태. 쓴 적이 없으면 null. */
  readonly answering: LetterState | null;
  /** 어느 의견에도 넣지 못한 심사평의 글. */
  readonly leftover: readonly string[];
  readonly comments: readonly CommentView[];
}
