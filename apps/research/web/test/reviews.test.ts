import type { CommentState, CommentView } from '@api/review.ts';
import type { SubmissionView } from '@api/submission.ts';
import { expect, test } from 'bun:test';

import { canDraft, cautions, commentsText, reviewed } from '../src/screens/study/reviews.ts';

const comment = (state: CommentState, patch: Partial<CommentView> = {}) =>
  ({ state, left: '', stale: false, unknown: [], need: 'explain', changes: [], answer: '', ...patch }) as CommentView;
const sent = (id: number, result: SubmissionView['result'], review = false) =>
  ({ id, result, review: review ? { reading: 'DONE' } : null }) as SubmissionView;

test('심사평을 넣은 투고와, 수정 요청이나 거절을 받은 마지막 투고를 보인다', () => {
  expect(reviewed([sent(3, null), sent(2, 'REVISION', true), sent(1, 'REJECTED')]).map((s) => s.id)).toEqual([2]);
  expect(reviewed([sent(3, 'REVISION'), sent(2, 'REVISION')]).map((s) => s.id)).toEqual([3]);
  expect(reviewed([sent(3, 'ACCEPTED')])).toEqual([]);
});

test('의견을 상태마다 세고, 답변이 없는 의견이 있을 때만 초안을 작성한다', () => {
  const list = [comment('OPEN'), comment('ANSWERED'), comment('ANSWERED')];
  expect(commentsText(list)).toBe('의견 3개: 작업 전 1, 답변 초안 2.');
  const b = { comments: list, reading: 'DONE', answering: null } as const;
  expect(canDraft(b)).toBe(true);
  expect(canDraft({ ...b, answering: 'RUNNING' })).toBe(false);
  expect(canDraft({ ...b, comments: list.slice(1) })).toBe(false);
});

test('보내기 전에 살펴볼 것을 알린다', () => {
  expect(cautions(comment('ANSWERED', { answer: '설명합니다' }))).toEqual([]);
  const all = cautions(comment('ANSWERED', { answer: '고쳤습니다', need: 'change', unknown: ['8.1'], stale: true, left: '실험' }));
  expect(all).toHaveLength(4);
  expect(all[1]).toContain('8.1');
});
