import { expect, test } from 'bun:test';

import type { GovernanceView } from '../src/api/harness.ts';
import { changedEvidence, evidenceDigest, evidenceIssues } from '../src/harness/evidence-check.ts';
import { claimsProblem, judgeCriteria } from '../src/harness/goal.ts';
import { parseEntries } from '../src/harness/governance.ts';

const snap: GovernanceView = {
  present: true,
  charter: parseEntries(
    '## CC 핵심\n- 위상: 핵심\n\n## H1 하나\n- 위상: 하위\n\n## H2 둘\n- 위상: 하위\n\n## H3 셋\n- 상태: 폐지(2026-12-01)\n',
  ),
  scope: parseEntries(
    '## SC1 본류\n- 분류: 본류\n- 주장: H1, H2\n- 상태: 진행 중\n\n## SC2 뒤로\n- 분류: 후속\n- 상태: 보류\n\n## SC3 접음\n- 분류: 본류\n- 상태: 기각\n',
  ),
  criteria: parseEntries(
    '## EC0 공통\n- 주장: 전체\n- 상태: 확정\n\n## EC1 하나\n- 주장: H1\n- 상태: 확정(2026-12-22 승인)\n\n## EC2 둘\n- 주장: H2\n- 상태: 미정\n',
  ),
  evidence: parseEntries('## E1 근거\n- 주장: H1\n'),
  rules: [],
  profiles: [],
};

test('작업은 지금 유효한 주장이나 범위에만 맡긴다(R1, R7)', () => {
  expect(claimsProblem(snap, ['H1', 'SC1', 'E1'], null)).toBeNull();
  // 하나라도 없으면 거부한다
  expect(claimsProblem(snap, ['H1', 'H9'], null)).toContain('H9');
  expect(claimsProblem(snap, ['E1'], null)).toContain('하나는 이어야');
  expect(claimsProblem(snap, ['H3'], null)).toContain('폐지한 주장');
  expect(claimsProblem(snap, ['H1', 'SC2'], null)).toContain('후속으로 미룬');
  expect(claimsProblem(snap, ['SC3'], null)).toContain('기각한 범위');
  // 범위를 바꾸기로 승인했으면 된다. 지침을 고치는 승인으로는 안 된다
  expect(claimsProblem(snap, ['SC2'], 'scope')).toBeNull();
  expect(claimsProblem(snap, ['SC2'], 'agents')).toContain('후속');
});

test('판정용 실험은 받치는 주장마다 확정된 기준이 있어야 한다(R3)', () => {
  expect(judgeCriteria(snap, ['H1'])).toEqual({ claims: ['H1'], criteria: ['EC1'], missing: [] });
  expect(judgeCriteria(snap, ['SC1'])).toEqual({ claims: ['H1', 'H2'], criteria: ['EC1'], missing: ['H2'] });
  expect(judgeCriteria(snap, ['SC3']).claims).toEqual([]);
});

const entry = (fields: string) => parseEntries(`## E1 근거\n${fields}\n`);
const check = (before: string | null, after: string, extra: Partial<Parameters<typeof evidenceIssues>[0]> = {}) =>
  evidenceIssues({
    before: before === null ? [] : entry(before),
    after: entry(after),
    snap,
    exploratoryDirs: ['results/x1'],
    measured: [
      { dir: 'results/r1', machine: 'local A 8코어' },
      { dir: 'results/r2', machine: 'local A 8코어' },
      { dir: 'results/r3', machine: 'local B 4코어' },
    ],
    verified: new Set(),
    owner: '실험',
    ...extra,
  }).map((i) => i.type);

test('근거 항목의 지문은 「검증」 칸에 흔들리지 않고 내용이 바뀌면 달라진다', () => {
  const [a] = entry('- 값: 1\n- 검증: 미검증');
  const [b] = entry('- 검증: 검증됨\n- 값: 1');
  const [c] = entry('- 값: 2');
  expect(evidenceDigest(a!)).toBe(evidenceDigest(b!));
  expect(evidenceDigest(a!)).not.toBe(evidenceDigest(c!));
  expect(changedEvidence([a!], [b!])).toEqual([]);
  expect(changedEvidence([a!], [c!])).toHaveLength(1);
});

test('서버 점검: 탐색 결과로 판정, 기준 없는 판정, 에이전트가 적은 「검증됨」을 잡는다', () => {
  expect(check(null, '- 주장: H1\n- 방향: 지지\n- 종류: 실측\n- 파일: results/r1/a.csv')).toEqual([]);
  expect(check(null, '- 주장: H1\n- 방향: 지지\n- 파일: results/r1/a.csv, results/r2/a.csv')).toEqual([]);
  expect(check(null, '- 주장: H1\n- 방향: 지지\n- 파일: results/r1/a.csv, results/r3/a.csv')).toEqual(['다른 PC의 측정 비교']);
  expect(check(null, '- 주장: H1\n- 방향: 지지\n- 파일: results/x1/a.csv')).toEqual(['탐색 결과로 판정']);
  expect(check(null, '- 주장: H1\n- 방향: 미확정\n- 파일: results/x1/a.csv')).toEqual([]);
  expect(check(null, '- 주장: H2\n- 방향: 반박\n- 종류: 실측')).toEqual(['기준 없는 판정']);
  expect(check(null, '- 주장: H1\n- 검증: 검증됨')).toEqual(['검증 표시']);
  // 앞서 문서에 있던 표시는 내용이 그대로면 두고, 내용을 바꾸면 풀어야 한다
  expect(check('- 값: 1\n- 검증: 검증됨', '- 값: 1\n- 검증: 검증됨')).toEqual([]);
  expect(check('- 값: 1\n- 검증: 검증됨', '- 값: 2\n- 검증: 검증됨')).toEqual(['검증 표시']);
  const digest = evidenceDigest(entry('- 값: 1')[0]!);
  expect(check('- 값: 1\n- 검증: 미검증', '- 값: 1\n- 검증: 검증됨', { verified: new Set([digest]) })).toEqual([]);
});
