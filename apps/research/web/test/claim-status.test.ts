import type { ClaimStatus } from '@api/harness.ts';
import { expect, test } from 'bun:test';

import { attemptText, placeOf } from '../src/screens/experiments/rows.ts';
import { claimNotes, claimTone, coreOf } from '../src/screens/overview/claim-status.ts';

const empty: ClaimStatus = {
  id: 'H1',
  title: '정확성',
  standing: 'OPEN',
  support: { total: 0, verified: 0 },
  refute: { total: 0, verified: 0 },
  open: 0,
  documentOnly: 0,
  criteria: ['EC1'],
  trials: 0,
  judged: 0,
};
const texts = (c: ClaimStatus) => claimNotes(c).map((n) => n.text);

test('주장 줄: 뒷받침과 반대, 검증된 수, 비어 있는 것을 적는다', () => {
  expect(texts(empty)).toEqual(['근거 없음']);
  expect(texts({ ...empty, support: { total: 3, verified: 1 }, open: 1, documentOnly: 2, criteria: [], trials: 5, judged: 2 })).toEqual([
    '뒷받침 3개(검증 1개)',
    '판단하기 어려운 근거 1개',
    '문서에만 검증됨으로 표시된 근거 2개',
    '판정 기준 미정',
    '실험 5번(판정용 2번)',
  ]);
});

test('배지 색: 근거를 모두 검증해야 초록이나 빨강을 쓴다', () => {
  const one = { total: 1, verified: 1 };
  expect(claimTone(empty)).toBe('plain');
  expect(claimTone({ ...empty, standing: 'SUPPORTED', support: { total: 2, verified: 1 } })).toBe('wait');
  expect(claimTone({ ...empty, standing: 'SUPPORTED', support: one })).toBe('ok');
  expect(claimTone({ ...empty, standing: 'REFUTED', refute: one })).toBe('bad');
  expect(claimTone({ ...empty, standing: 'MIXED', support: one, refute: one })).toBe('wait');
});

test('핵심 질문: 화면 위의 연구 질문과 같으면 핵심 주장을 보인다', () => {
  const charter = [{ id: 'CC', title: '핵심', fields: { 문장: '구간별 대응이 낫다', 질문: '무엇이 나은가?' } }];
  expect(coreOf({ charter }, null)).toBe('무엇이 나은가?');
  expect(coreOf({ charter }, '무엇이 나은가?')).toBe('구간별 대응이 낫다');
  expect(coreOf({ charter: [] }, null)).toBe('');
});

test('실행 위치와 시도 횟수의 글', () => {
  expect(placeOf('local')).toBeNull();
  expect(placeOf('ssh:me@lab:~/a')).toEqual({ host: 'me@lab', dir: '~/a' });
  expect(attemptText({ no: 1, total: 1, judged: 0, failed: 0 })).toBeNull();
  expect(attemptText({ no: 2, total: 3, judged: 1, failed: 1 })).toBe('같은 시험 3번 가운데 2번째(판정용 1번, 실패나 중지 1번)');
});
