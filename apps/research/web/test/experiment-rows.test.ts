import { expect, test } from 'bun:test';

import { mineCheckNote, mineNote } from '../src/screens/experiments/rows.ts';

test('검증 카드의 한 줄: 통과한 탐색은 근거로 쓰지 않는다고 함께 적는다', () => {
  const ok = { label: '검증 통과', tone: 'ok' } as const;
  expect(mineCheckNote({ check: ok, purpose: 'judge' })).not.toContain('탐색');
  expect(mineCheckNote({ check: ok, purpose: 'explore' })).toContain('근거로는 쓰지 않습니다');
  expect(mineCheckNote({ check: { label: '검증에서 다름', tone: 'bad' }, purpose: 'judge' })).toContain('근거로 쓰지 마세요');
  expect(mineCheckNote({ check: { label: '검증 전', tone: 'plain' }, purpose: null })).toBe('아직 검증하지 않은 결과입니다.');
});

test('목록의 한 줄: 끝난 실험은 목적을 적는다', () => {
  expect(mineNote({ status: 'DONE', purpose: 'judge' })).toContain('판정 기준');
  expect(mineNote({ status: 'DONE', purpose: 'explore' })).toContain('탐색');
});
