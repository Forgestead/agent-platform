import { expect, test } from 'bun:test';

import type { GovernanceEntry, GovernanceView } from '../src/api/harness.ts';
import { claimStatuses } from '../src/harness/claim-status.ts';
import { evidenceDigest } from '../src/harness/evidence-check.ts';

const entry = (id: string, fields: Record<string, string> = {}): GovernanceEntry => ({ id, title: `${id} 제목`, fields });
const ev = (id: string, claims: string, direction: string, checked = '미검증') =>
  entry(id, { 주장: claims, 방향: direction, 검증: checked });

const E1 = ev('E1', 'H1', '지지');
const E2 = ev('E2', 'H1, H2', '반박', '검증됨');
const snap: GovernanceView = {
  present: true,
  charter: [entry('CC'), entry('H1'), entry('H2'), entry('H3'), entry('H4', { 상태: '폐지' })],
  evidence: [E1, E2, ev('E3', 'H1', '미확정'), entry('E4', { 주장: 'H3', 방향: '지지', 상태: '폐지' })],
  scope: [],
  criteria: [entry('EC1', { 주장: 'H2', 상태: '확정(2026-12-22 승인)' })],
  rules: [],
  profiles: [],
};

test('주장마다 지지와 반박, 플랫폼이 검증한 수, 문서에만 적힌 검증, 판정 기준, 시도를 센다', () => {
  const trials = [
    { claims: ['H1'], judge: false },
    { claims: ['H1', 'H2'], judge: true },
  ];
  const [h1, h2, h3, ...rest] = claimStatuses(snap, new Set([evidenceDigest(E1)]), trials);
  expect(rest).toEqual([]);
  expect(h1).toMatchObject({
    id: 'H1',
    standing: 'MIXED',
    support: { total: 1, verified: 1 },
    refute: { total: 1, verified: 0 },
    open: 1,
    documentOnly: 1,
    criteria: [],
    trials: 2,
    judged: 1,
  });
  expect(h2).toMatchObject({ standing: 'REFUTED', criteria: ['EC1'], trials: 1 });
  expect(h3).toMatchObject({ standing: 'OPEN', open: 0, trials: 0 });
});

test('검증한 뒤 내용이 바뀐 근거는 검증된 것으로 세지 않는다', () => {
  const old = evidenceDigest(ev('E1', 'H1', '반박'));
  expect(claimStatuses(snap, new Set([old]), [])[0]?.support).toEqual({ total: 1, verified: 0 });
});
