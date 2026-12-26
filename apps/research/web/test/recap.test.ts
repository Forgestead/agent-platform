import type { RecapView } from '@api/harness.ts';
import { expect, test } from 'bun:test';

import { awayText, moveText, recapCounts, recapGroups } from '../src/lib/recap.ts';

const task = (id: number, claims: string[]) => ({ id, title: `작업 ${id}`, label: '검증 통과', tone: 'ok' as const, claims });
const recap = (patch: Partial<RecapView>): RecapView => ({
  since: 0,
  days: 0,
  claims: [],
  tasks: [],
  runs: { done: 0, failed: 0 },
  decisions: [],
  findings: [],
  papers: 0,
  ...patch,
});

test('있는 것만 세어 적는다', () => {
  expect(recapCounts(recap({ tasks: [task(1, ['H1'])], runs: { done: 2, failed: 0 }, papers: 3 }))).toEqual([
    '작업 1건',
    '실험 완료 2건',
    '새 문헌 3편',
  ]);
  expect(awayText(recap({}))).toBe('오늘');
  expect(awayText(recap({ days: 12 }))).toBe('지난 12일');
});

test('주장이 어떻게 바뀌었는지 조사를 맞춰 적는다', () => {
  const c = { id: 'H1', title: '', from: 'OPEN' as const, to: 'SUPPORTED' as const, verifiedBefore: 0, verifiedNow: 1 };
  expect(moveText(c)).toBe('아직 모름에서 근거 있음으로 바뀌었습니다. 검증된 근거가 0건에서 1건이 됐습니다.');
  expect(moveText({ ...c, to: 'MIXED', verifiedNow: 0 })).toBe('아직 모름에서 엇갈림으로 바뀌었습니다.');
  expect(moveText({ ...c, from: null })).toBe('새 주장입니다. 검증된 근거가 0건에서 1건이 됐습니다.');
});

test('한 주가 넘으면 주장별로 묶고, 작업은 한 번만 나온다', () => {
  const tasks = [task(1, ['H10', 'H2']), task(2, []), task(3, ['H2'])];
  expect(recapGroups(recap({ days: 2, tasks }))).toHaveLength(1);
  expect(recapGroups(recap({ days: 7, tasks })).map((g) => [g.claim, g.tasks.map((t) => t.id)])).toEqual([
    ['H2', [3]],
    ['H10', [1]],
    [null, [2]],
  ]);
  expect(recapGroups(recap({ days: 9 }))).toEqual([]);
});
