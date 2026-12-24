import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { ExperimentCheck } from '../src/api/research.ts';
import { experimentCheck, sameMetric } from '../src/experiment/check.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { type JobRig, jobRig, type Respond } from './support/jobs.ts';

let f: Fixture;
let rig: JobRig;
beforeEach(() => {
  f = fixture();
  rig = jobRig(f, { checks: true });
});
afterEach(() => f.cleanup());

const DIR = 'experiments/001-squares';
const plan: Respond = async (_req, tools) => {
  await tools.call('mcp__research__propose_experiment', {
    title: 'Squares',
    hypothesis: '제곱합은 385 다',
    steps: ['계산'],
    commands: ['python3 sum.py'],
    metrics: ['sum'],
    estimatedMinutes: 1,
  });
};
const run: Respond = async (req, tools) => {
  writeFileSync(join(req.cwd, DIR, 'out.csv'), 'n\n1\n2\n');
  mkdirSync(join(req.cwd, 'data'), { recursive: true });
  writeFileSync(join(req.cwd, 'data/raw.csv'), 'n\n3\n');
  await tools.call('mcp__research__record_experiment_result', {
    experimentId: 1,
    status: 'SUCCESS',
    metrics: [{ name: 'sum', value: 384.5, unit: 'pt' }],
    artifacts: ['out.csv', '../../data/raw.csv'],
    conclusion: '비밀결론',
    verdict: 'SUPPORTED',
    reproduction: { commands: [], environment: [] },
  });
};
const recheck =
  (value: number | null, verdict = 'SUPPORTED', blocked = ''): Respond =>
  async (_req, tools) => {
    await tools.call('mcp__research__save_experiment_check', {
      metrics: [{ name: 'sum', value, how: 'out.csv 의 제곱을 더함' }],
      verdict,
      note: '',
      blocked,
    });
  };

/** 계획, 승인, 실행까지 돌리고 저절로 이어진 검증을 기다린다. */
async function finish(...checks: Respond[]) {
  const p = f.project();
  rig.respond(plan, run, ...checks);
  rig.jobs.plan(p.id, '아이디어');
  await rig.idle();
  const exp = rig.s.experiments.list(p.id)[0]!;
  rig.jobs.approve(exp.id);
  await rig.idle();
  return { p, get: () => rig.s.experiments.get(exp.id), id: exp.id };
}

test('실행이 끝나면 다른 세션이 결론과 값을 모르는 채 사본에서 다시 계산한다', async () => {
  let files: string[] = [];
  let cwd = '';
  const { p, get } = await finish(async (req, tools) => {
    cwd = req.cwd;
    files = readdirSync(join(cwd, DIR)).sort();
    expect(existsSync(join(cwd, 'data/raw.csv'))).toBe(true);
    await recheck(384.6)(req, tools);
  });
  const req = rig.requests[2]!;
  expect(files).toEqual(['out.csv', 'plan.md']);
  expect(cwd).not.toBe(p.root);
  expect(existsSync(cwd)).toBe(false);
  expect(req.resumeSessionId).toBeNull();
  expect(req.appendSystemPrompt ?? '').toBe('');
  expect(req.prompt).toContain('- sum (pt)');
  for (const hidden of ['384.5', '비밀결론', 'SUPPORTED']) {
    expect(req.prompt).not.toContain(hidden);
  }
  expect(req.sandbox?.filesystem?.denyRead).toContain(p.root);
  expect(req.sandbox?.filesystem?.denyWrite).toContain(cwd);
  expect(experimentCheck(get())).toEqual({ label: '검증 통과', tone: 'ok' });
  expect(get().purpose).toBe('explore');
});

test('값이나 판정이 다르면 다르다고, 계산하지 못하면 못 했다고 보인다', async () => {
  const { get, id } = await finish(recheck(300));
  expect(experimentCheck(get())?.label).toBe('검증에서 다름');

  rig.respond(recheck(384.5, 'REFUTED'));
  rig.jobs.verifyExperiment(id);
  await rig.idle();
  expect(experimentCheck(get())?.label).toBe('검증에서 다름');
  // 사람이 고친 판정은 검증 에이전트의 판정과 견주지 않는다
  rig.s.experiments.setVerdict(id, 'INCONCLUSIVE');
  expect(experimentCheck(get())?.label).toBe('검증 통과');

  rig.respond(recheck(null, 'INCONCLUSIVE', '원시 결과가 없다'));
  rig.jobs.verifyExperiment(id);
  await rig.idle();
  expect(experimentCheck(get())?.label).toBe('검증하지 못함');
});

test('검증 기록 없이 끝나면 통과로 보지 않고, 지표를 빠뜨린 기록은 받지 않는다', async () => {
  const { get } = await finish(async (_req, tools) => {
    const out = await tools.call('mcp__research__save_experiment_check', { metrics: [], verdict: 'SUPPORTED', note: '', blocked: '' });
    expect(out.isError).toBe(true);
  });
  expect(get().checked).toMatchObject({ state: 'BLOCKED', note: expect.stringContaining('검증 기록') });
});

test('끝나지 않은 실험은 검증하지 않는다', async () => {
  const p = f.project();
  rig.respond(plan);
  rig.jobs.plan(p.id, '아이디어');
  await rig.idle();
  expect(() => rig.jobs.verifyExperiment(1)).toThrow('끝난 실험');
});

test('이어진 주장마다 확정된 기준이 있어야 판정용으로 적는다', () => {
  const p = f.project();
  const s = rig.s.experiments;
  const input = { title: 'A', hypothesis: 'h', steps: [], commands: [], metrics: [], estimatedMinutes: 1, claims: ['H1', 'H1'] };
  const exp = s.propose(p.id, input);
  expect(exp.claims).toEqual(['H1']);
  s.approve(exp.id);
  expect(s.markRunning(exp.id, 1, ['C1'])).toMatchObject({ purpose: 'judge', criteria: ['C1'] });
});

test('같은 값: 기록한 자릿수로 반올림해 같거나 0.5% 안', () => {
  const same = (mine: number | null, theirs: number) => sameMetric({ mine, theirs });
  expect(same(0.8149, 0.81)).toBe(true);
  expect(same(0.82, 0.81)).toBe(false);
  expect(same(1004, 1000)).toBe(true);
  expect(same(0, 0)).toBe(true);
  expect(same(null, 0)).toBe(false);
  const checked: ExperimentCheck = { state: 'PENDING', metrics: [], verdict: null, note: '', at: 0 };
  expect(experimentCheck({ status: 'DONE', checked, verdict: null, verdictBy: null })?.tone).toBe('busy');
  expect(experimentCheck({ status: 'FAILED', checked: null, verdict: null, verdictBy: null })).toBeNull();
});
