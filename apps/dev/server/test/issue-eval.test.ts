import { existsSync } from 'node:fs';

import { expect, test } from 'bun:test';

import { evalIssues } from '../scripts/issue-eval/issues.ts';
import { type EvalResult, type EvalRun, report, summarize, sumTokens } from '../scripts/issue-eval/results.ts';

const run = (o: Partial<EvalRun>): EvalRun => ({
  issue: 'a/x',
  round: 1,
  outcome: 'pass',
  why: null,
  verified: true,
  refixes: 0,
  seconds: 10,
  tokensIn: 1000,
  tokensOut: 100,
  ...o,
});

test('결과가 없는 실행은 세지 않고, 멈춘 실행은 통과하지 못한 것으로 센다', () => {
  const s = summarize([
    run({ refixes: 1, seconds: 20 }),
    run({ outcome: 'stopped', verified: null, seconds: 40 }),
    run({ outcome: 'void', verified: null, seconds: 9000 }),
  ]);
  expect(s).toMatchObject({ runs: 2, voids: 1, passed: 1, missed: 0, blocked: 0, refixes: 0.5, seconds: 30 });
  expect(summarize([])).toMatchObject({ runs: 0, seconds: 0 });
});

test('검증과 채점이 엇갈린 것을 센다', () => {
  const s = summarize([run({ verified: false }), run({ outcome: 'fail', verified: true }), run({ outcome: 'fail', verified: false })]);
  expect(s).toMatchObject({ passed: 1, missed: 1, blocked: 1 });
});

test('양쪽에 다 있는 이슈만 견준다', () => {
  const settings = { version: '1', commit: 'c', model: 'haiku', effort: 'low', gate: false, retries: 2 };
  const before: EvalResult = { settings, runs: [run({}), run({ outcome: 'fail' }), run({ issue: 'a/y', outcome: 'fail' })] };
  const after: EvalResult = { settings: { ...settings, gate: true }, runs: [run({}), run({})] };
  const text = report([before, after]);
  expect(text).toContain('| 통과 | 1/2 (50%) | 2/2 (100%) |');
  expect(text).toContain('| a/x | 1/2 | 2/2 |');
  expect(text).toContain('한쪽에만 있어 뺀 이슈: a/y');
});

test('세션 기록의 토큰을 더한다', () => {
  expect(sumTokens(['■ 분석 완료 · 3턴 · 토큰 in=120 out=7 · 4s', null, '■ 수정 완료 · 토큰 in=30 out=3 · 1s'])).toEqual({
    tokensIn: 150,
    tokensOut: 10,
  });
});

test('이슈마다 제목, 본문, 숨긴 시험, 채점을 확인할 답이 있다', () => {
  const issues = evalIssues();
  expect(issues.length).toBeGreaterThan(0);
  for (const i of issues) {
    expect(i.title, i.id).not.toBe('');
    expect(i.body, i.id).not.toBe('');
    expect([i.repo, i.hidden, i.good, i.bad].filter((d) => !existsSync(d))).toEqual([]);
  }
});
