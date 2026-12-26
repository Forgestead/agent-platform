import type { SentenceView } from '@api/paper.ts';
import { expect, test } from 'bun:test';

import { filtered, omissionCount, paperSections, paperSummary, stateCounts } from '../src/screens/study/paper.ts';

const s = (patch: Partial<SentenceView>): SentenceView => ({
  digest: 'd',
  path: 'paper/a.md',
  line: 1,
  section: '서론',
  text: '문장',
  state: 'OK',
  kind: 'plain',
  evidence: [],
  sources: [],
  note: '',
  request: '',
  accepted: null,
  ...patch,
});
const counts = { OK: 0, ACCEPTED: 0, PROBLEM: 0, STALE: 0, UNVERIFIED: 0, UNCHECKED: 0 };

test('필터: 남은 문장은 문제, 근거가 바뀐 것, 근거 검증 전, 확인 전', () => {
  const all = (['OK', 'ACCEPTED', 'PROBLEM', 'STALE', 'UNVERIFIED', 'UNCHECKED'] as const).map((state) => s({ state }));
  expect(filtered(all, 'OPEN').map((x) => x.state)).toEqual(['PROBLEM', 'STALE', 'UNVERIFIED', 'UNCHECKED']);
  expect(filtered(all, 'ALL')).toHaveLength(6);
  expect(filtered(all, 'OK')).toHaveLength(1);
});

test('절 묶음: 원고의 차례를 지키고, 이름이 같은 절도 떨어져 있으면 따로', () => {
  const list = [s({}), s({}), s({ section: '결과' }), s({}), s({ path: 'paper/b.md' })];
  expect(paperSections(list).map((g) => [g.path, g.title, g.sentences.length])).toEqual([
    ['paper/a.md', '서론', 2],
    ['paper/a.md', '결과', 1],
    ['paper/a.md', '서론', 1],
    ['paper/b.md', '서론', 1],
  ]);
});

test('요약과 빠뜨린 내용의 수', () => {
  expect(paperSummary({ sentences: [s({}), s({})], counts: { ...counts, OK: 1, PROBLEM: 1 } })).toContain('1개가 남았습니다');
  expect(paperSummary({ sentences: [s({})], counts: { ...counts, ACCEPTED: 1 } })).toContain('모두 확인');
  const missing = [
    { id: 'E1', title: '', accepted: null },
    { id: 'E2', title: '', accepted: '이유' },
  ];
  expect(omissionCount({ missing, trace: null })).toBe(1);
});

test('절의 머리: 상태마다 센 수를 급한 것부터 적고 없는 것은 뺀다', () => {
  const list = [s({ state: 'OK' }), s({ state: 'PROBLEM' }), s({ state: 'OK' })];
  expect(stateCounts(list)).toEqual([
    { state: 'PROBLEM', n: 1 },
    { state: 'OK', n: 2 },
  ]);
});
