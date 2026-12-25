import { describe, expect, test } from 'bun:test';

import { issueBadge, move, planId, progressLine } from '../src/screens/plan/view.ts';

describe('계획 화면', () => {
  test('주소의 계획 번호', () => {
    expect(planId('#p=12')).toBe(12);
    expect(planId('')).toBeNull();
    expect(planId('#p=x')).toBeNull();
  });

  test('목록 한 줄: 승인 전에는 이슈 수, 진행 중에는 끝난 수와 지금 이슈', () => {
    expect(progressLine({ state: 'DRAFTING', finished: 0, total: 0, current: null })).toBe('');
    expect(progressLine({ state: 'REVIEW', finished: 0, total: 3, current: null })).toBe('이슈 3개');
    expect(progressLine({ state: 'RUNNING', finished: 1, total: 3, current: '검색 추가' })).toBe('이슈 1/3 완료 · 검색 추가');
  });

  test('이슈 상태: 세션이 끝났어도 병합 전이면 병합 대기', () => {
    const session = (state: string) => ({ id: 1, state, prUrl: null });
    expect(issueBadge({ state: 'WAITING', session: null })[1]).toBe('대기 중');
    expect(issueBadge({ state: 'RUNNING', session: null })[1]).toBe('시작 전');
    expect(issueBadge({ state: 'RUNNING', session: session('DONE') })[1]).toBe('병합 대기');
    expect(issueBadge({ state: 'DONE', session: session('DONE') })[1]).toBe('완료');
  });

  test('순서 옮기기: 끝에서는 그대로', () => {
    expect(move(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(move(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(move(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
});
