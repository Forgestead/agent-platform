import type { ClaimStatus } from '@api/harness.ts';
import type { ClaimCheckItem } from '@api/views.ts';
import { expect, test } from 'bun:test';

import { boardRows, pickRows } from '../src/screens/overview/claims-board.ts';

const none = { total: 0, confirmed: 0 };
const item = (claim: string, patch: Partial<ClaimCheckItem> = {}): ClaimCheckItem => ({
  claim,
  title: `${claim} 제목`,
  name: null,
  counts: { SUPPORTS: none, CONTRADICTS: none, OVERLAPS: none },
  assessment: null,
  ...patch,
});
const status = (id: string, standing: ClaimStatus['standing'] = 'OPEN'): ClaimStatus => ({
  id,
  title: `${id} 문서 제목`,
  standing,
  support: { total: 0, verified: 0 },
  refute: { total: 0, verified: 0 },
  open: 0,
  documentOnly: 0,
  criteria: [],
  trials: 0,
  judged: 0,
});
const proposal: ClaimCheckItem['assessment'] = {
  standing: 'OPEN',
  summary: '',
  papers: [],
  unfounded: false,
  proposal: { route: 'TEAM', title: '좁힌다', brief: '' },
};

test('점검의 차례에 근거를 붙이고, 점검에 없는 주장도 빠뜨리지 않는다', () => {
  const rows = boardRows([status('H1'), status('H2')], [item('CC'), item('H2', { title: null })]);
  expect(rows.map((r) => [r.id, r.title, r.status !== null, r.check !== null])).toEqual([
    ['CC', 'CC 제목', false, true],
    ['H2', 'H2 문서 제목', true, true],
    ['H1', 'H1 문서 제목', true, false],
  ]);
  // 비교한 문헌이 없거나 기준 문서가 없어도 있는 쪽으로 만든다
  expect(boardRows([status('H1')], []).map((r) => r.id)).toEqual(['H1']);
  expect(boardRows([], [item('H1')]).map((r) => r.id)).toEqual(['H1']);
});

test('거르기: 제안이 있는 것, 반대나 겹침이 있는 것', () => {
  const rows = boardRows(
    [status('H1', 'REFUTED'), status('H2'), status('H3', 'SUPPORTED')],
    [
      item('H1'),
      item('H2', { counts: { SUPPORTS: none, CONTRADICTS: none, OVERLAPS: { total: 1, confirmed: 1 } } }),
      item('H3', { assessment: proposal }),
    ],
  );
  expect(pickRows(rows, 'ALL')).toHaveLength(3);
  expect(pickRows(rows, 'AGAINST').map((r) => r.id)).toEqual(['H1', 'H2']);
  expect(pickRows(rows, 'PROPOSED').map((r) => r.id)).toEqual(['H3']);
});
