import { COMMENT_STATE_LABELS, COMMENT_STATES, type CommentState, type CommentView, type ReviewBoard } from '@api/review.ts';
import type { SubmissionView } from '@api/submission.ts';

/** 심사 대응 화면의 계산(시험: test/reviews.test.ts). */

export const COMMENT_TONE: Readonly<Record<CommentState, string>> = {
  OPEN: 'gray',
  WORKING: 'run',
  READY: 'gray',
  ANSWERED: 'wait',
  CONFIRMED: 'ok',
};

/** 심사 의견을 보일 투고: 심사평을 넣은 것과, 결과를 받은 마지막 투고. */
export function reviewed(submissions: readonly SubmissionView[]): readonly SubmissionView[] {
  return submissions.filter((s, i) => s.review !== null || (i === 0 && (s.result === 'REVISION' || s.result === 'REJECTED')));
}

export function commentsText(list: readonly Pick<CommentView, 'state'>[]): string {
  const parts = COMMENT_STATES.map((s) => [s, list.filter((c) => c.state === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${COMMENT_STATE_LABELS[s]} ${n}`);
  return `의견 ${list.length}개: ${parts.join(', ')}.`;
}

/** 답변 초안을 작성할 수 있는가. 이미 있는 답변은 덮지 않는다. */
export const canDraft = (b: Pick<ReviewBoard, 'comments' | 'reading' | 'answering'>): boolean =>
  b.reading !== 'RUNNING' && b.answering !== 'RUNNING' && b.comments.some((c) => c.state === 'OPEN' || c.state === 'READY');

/** 답변을 보내기 전에 살펴볼 것. */
export function cautions(c: Pick<CommentView, 'left' | 'stale' | 'unknown' | 'need' | 'changes' | 'answer'>): string[] {
  return [
    ...(c.left === '' ? [] : [`남은 일: ${c.left}`]),
    ...(c.unknown.length === 0 ? [] : [`원고와 검증된 근거에서 찾지 못한 숫자: ${c.unknown.join(', ')}`]),
    ...(c.stale ? ['답변을 작성한 뒤 수정한 문장이 다시 바뀌었습니다.'] : []),
    ...(c.need === 'change' && c.answer !== '' && c.changes.length === 0 ? ['연결된 수정 문장이 없습니다.'] : []),
  ];
}
