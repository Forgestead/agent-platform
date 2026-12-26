import type { TimelineItem } from '@api/views.ts';
import { expect, test } from 'bun:test';

import { foldText, foldTimeline } from '../src/screens/overview/timeline-fold.ts';

const job = (id: number, title: string, status: TimelineItem['status']) => ({ id, kind: 'H_PAPER', title, status }) as TimelineItem;

test('잇따른 같은 작업만 최근 것 한 줄로 묶고, 실행 중인 것은 따로 둔다', () => {
  const rows = foldTimeline([
    job(6, '근거', 'RUNNING'),
    job(5, '근거', 'DONE'),
    job(4, '근거', 'FAILED'),
    job(3, '심사', 'DONE'),
    job(2, '근거', 'DONE'),
  ]);
  expect(rows.map((r) => [r.item.id, r.times, r.bad])).toEqual([
    [6, 1, 0],
    [5, 2, 1],
    [3, 1, 0],
    [2, 1, 0],
  ]);
  expect(foldTimeline([])).toEqual([]);
});

test('묶은 수의 글: 실패를 숨기지 않는다', () => {
  expect(foldText({ times: 1, bad: 0 })).toBe('');
  expect(foldText({ times: 3, bad: 0 })).toBe('최근 3번');
  expect(foldText({ times: 4, bad: 1 })).toBe('최근 4번 가운데 실패하거나 중단 1번');
});
