import { expect, test } from 'bun:test';

import type { ReviewCommentRow } from '../src/db/schema.ts';
import type { HarnessTaskRow } from '../src/db/schema.ts';
import { sentencesOf } from '../src/paper/manuscript.ts';
import { changedSentences, commentState, copied, madeUp, uncovered, unknownNumbers } from '../src/rebuttal/comments.ts';
import type { CommentsInput } from '../src/rebuttal/rebuttal-tools.ts';

const LETTER = `Reviewer #1
This paper compares several policies for service recovery.
1. The number of baselines is too small. Please also report the variance of each run.
2. The threshold in Section 3
is not justified by any experiment.`;
const comment = (quote: string) => ({ reviewer: 'Reviewer #1', quote, ask: '할 일', major: true, need: 'change' as const });
const input = (quotes: string[], skipped: string[] = []): CommentsInput => ({
  comments: quotes.map(comment),
  skipped: skipped.map((quote) => ({ quote, why: '요약' })),
});

test('심사평에 없는 문장을 의견이라고 하면 그 번호를 돌려준다', () => {
  expect(madeUp(LETTER, input(['The number of baselines is too small.', 'Add ten more baselines.']))).toEqual([2]);
  // 줄바꿈이 달라도 같은 글이다
  expect(madeUp(LETTER, input(['The threshold in Section 3 is not justified by any experiment.']))).toEqual([]);
});

test('어느 의견에도 넣지 않은 글을 찾는다', () => {
  const all = input(
    [
      'The number of baselines is too small.',
      'Please also report the variance of each run.',
      'The threshold in Section 3\nis not justified by any experiment.',
    ],
    ['This paper compares several policies for service recovery.'],
  );
  expect(uncovered(LETTER, all)).toEqual([]);
  expect(uncovered(LETTER, { ...all, comments: all.comments.slice(0, 1) })).toEqual([
    '1. The number of baselines is too small. Please also report the variance of each run.',
    '2. The threshold in Section 3',
    'is not justified by any experiment.',
  ]);
});

test('심사평의 문장을 그대로 옮긴 글을 가려낸다', () => {
  const quote = 'The number of baselines is too small to support the claim.';
  expect(copied(quote, '심사자: The number of baselines is too small to support')).toBe(true);
  expect(copied(quote, '비교군을 하나 더한다')).toBe(false);
  expect(copied('짧다', '짧다')).toBe(false);
});

test('답변의 수 가운데 자료에 없는 것만 고른다', () => {
  expect(unknownNumbers('복구 시간이 12.5초에서 8.1초로 줄었고 표 2에 적었다. 30회 돌렸다.', ['평균 12.5초', '30회'])).toEqual(['8.1']);
});

test('낸 투고본에 없던 문장만 고친 것으로 센다', () => {
  const of = (text: string) => sentencesOf({ path: 'paper/main.md', text });
  const changed = changedSentences(of('# 가\n첫 문장이다. 둘째 문장이다.\n'), of('# 가\n둘째 문장이다. 셋째 문장이다.\n'));
  expect(changed.map((s) => s.text)).toEqual(['셋째 문장이다.']);
});

test('의견의 상태는 이은 작업과 답변에서 정해진다', () => {
  const at = (n: number) => new Date(n);
  const c = (patch: object) => ({ answer: '', left: '', answeredAt: null, confirmedAt: null, ...patch }) as ReviewCommentRow;
  const t = (state: string, n: number) => ({ state, updatedAt: at(n) }) as HarnessTaskRow;
  expect(commentState(c({}), [])).toBe('OPEN');
  expect(commentState(c({}), [t('MERGED', 5), t('WORKING', 6)])).toBe('WORKING');
  expect(commentState(c({}), [t('MERGED', 5)])).toBe('READY');
  // 실패한 작업만 있으면 다시 손대야 한다
  expect(commentState(c({}), [t('FAILED', 5)])).toBe('OPEN');
  const answered = { answer: '고쳤습니다', answeredAt: at(7) };
  expect(commentState(c(answered), [t('MERGED', 5)])).toBe('ANSWERED');
  expect(commentState(c({ ...answered, confirmedAt: at(8) }), [t('MERGED', 5)])).toBe('CONFIRMED');
  // 답을 쓴 뒤에 끝난 작업이 있으면 답을 다시 쓴다
  expect(commentState(c({ ...answered, confirmedAt: at(8) }), [t('MERGED', 9)])).toBe('READY');
  expect(commentState(c({ ...answered, left: '실험이 남았다' }), [t('MERGED', 5)])).toBe('OPEN');
});
