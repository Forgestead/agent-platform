import type { PaperView, SentenceView } from '@api/paper.ts';
import { expect, test } from 'bun:test';

import { filtered, omissionCount, paperSections, paperStep, paperSummary, stateCounts } from '../src/screens/study/paper.ts';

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

test('다음 할 일: 사람이 고칠 것, 다시 확인하기, 모의 심사, 확정의 차례', () => {
  const step = (patch: object) =>
    paperStep({ counts, missing: [], trace: null, review: null, blockers: [], versions: [], ...patch } as unknown as PaperView);
  const all = { counts: { ...counts, PROBLEM: 2, STALE: 1, UNCHECKED: 4 }, missing: [{ accepted: null }], blockers: ['남음'] };
  expect(step(all)).toMatchObject({ act: 'sentences', show: 'PROBLEM', text: expect.stringContaining('2개') });
  expect(step({ ...all, trace: { state: 'RUNNING' } }).act).toBeNull();
  expect(step({ ...all, counts: { ...counts, UNCHECKED: 4 } }).act).toBe('omissions');
  expect(step({ ...all, counts: { ...counts, STALE: 1, UNCHECKED: 4 }, missing: [{ accepted: '다루지 않음' }] }).act).toBe('trace');
  expect(step({ counts: { ...counts, UNVERIFIED: 1 } }).show).toBe('UNVERIFIED');
  expect(step({ blockers: ['모의 심사'] }).act).toBe('review');
  expect(step({}).act).toBe('freeze');
  expect(step({ versions: [{ current: true }] }).act).toBeNull();
});
