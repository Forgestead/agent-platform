import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { type Fixture, fixture } from './support/fixture.ts';
import { callTool, services, type TestServices } from './support/services.ts';

let f: Fixture;
let s: TestServices;
beforeEach(() => {
  f = fixture();
  s = services(f);
});
afterEach(() => f.cleanup());

const plan = (title = 'Sum of Squares') => ({
  title,
  hypothesis: '1~10 제곱합은 385 다',
  steps: ['파이썬으로 계산', 'CSV 로 쓰기'],
  commands: ['python3 -c "print(sum(i*i for i in range(1, 11)))"'],
  metrics: ['sum'],
  estimatedMinutes: 1,
});

test('propose_experiment: 번호를 매겨 PLANNED 로 남기고 experiments/<번호>-<이름>/plan.md 를 쓴다', async () => {
  const p = f.project();
  const out = await callTool(s, { projectId: p.id, jobId: 3, kind: 'EXP_PLAN' }, 'propose_experiment', plan());
  expect(out.isError).toBe(false);
  const [exp] = s.experiments.list(p.id);
  expect(exp).toMatchObject({ no: 1, slug: 'sum-of-squares', status: 'PLANNED', jobId: 3, hypothesis: '1~10 제곱합은 385 다' });
  expect(out.context.proposed).toEqual([exp!.id]);
  const md = readFileSync(join(p.root, 'experiments/001-sum-of-squares/plan.md'), 'utf8');
  expect(md).toContain('# 실험 001: Sum of Squares');
  expect(md).toContain('1. 파이썬으로 계산');
  expect(md).toContain('python3 -c');
  await callTool(s, { projectId: p.id, kind: 'CHAT' }, 'propose_experiment', plan('두 번째 실험'));
  expect(s.experiments.list(p.id).map((e) => [e.no, e.slug])).toEqual([
    [2, 'exp'],
    [1, 'sum-of-squares'],
  ]);
  expect(existsSync(join(p.root, 'experiments/002-exp/plan.md'))).toBe(true);
});

test('propose_experiment: 재계획(EXP_PLAN + 실험 id)은 같은 실험의 계획을 고친다', async () => {
  const p = f.project();
  await callTool(s, { projectId: p.id, kind: 'EXP_PLAN' }, 'propose_experiment', plan());
  const [exp] = s.experiments.list(p.id);
  const out = await callTool(s, { projectId: p.id, kind: 'EXP_PLAN', experimentId: exp!.id, jobId: 8 }, 'propose_experiment', {
    ...plan(),
    steps: ['고친 단계'],
  });
  expect(out.isError).toBe(false);
  const all = s.experiments.list(p.id);
  expect(all.length).toBe(1);
  expect(all[0]?.plan.steps).toEqual(['고친 단계']);
  expect(readFileSync(join(p.root, 'experiments/001-sum-of-squares/plan.md'), 'utf8')).toContain('1. 고친 단계');
});

test('propose_experiment: 빈 단계, 음수 시간은 이유와 함께 오류', async () => {
  const p = f.project();
  expect((await callTool(s, { projectId: p.id }, 'propose_experiment', { ...plan(), steps: [] })).isError).toBe(true);
  expect((await callTool(s, { projectId: p.id }, 'propose_experiment', { ...plan(), estimatedMinutes: -1 })).isError).toBe(true);
  expect(s.experiments.list(p.id)).toEqual([]);
});

/** 계획 -> 승인 -> 실행 중인 실험 하나. */
async function running(projectId: number): Promise<{ readonly id: number; readonly dir: string }> {
  await callTool(s, { projectId, kind: 'EXP_PLAN' }, 'propose_experiment', plan());
  const [exp] = s.experiments.list(projectId);
  s.experiments.approve(exp!.id);
  s.experiments.markRunning(exp!.id, 77);
  return { id: exp!.id, dir: 'experiments/001-sum-of-squares' };
}

test('record_experiment_result: 지표, 만든 파일(프로젝트 기준 경로), 결론을 남기고 DONE', async () => {
  const p = f.project();
  const exp = await running(p.id);
  writeFileSync(join(p.root, exp.dir, 'result.csv'), 'n,sum\n10,385\n');
  mkdirSync(join(p.root, exp.dir, 'fig'));
  writeFileSync(join(p.root, exp.dir, 'fig', 'plot.png'), 'png');
  const out = await callTool(s, { projectId: p.id, kind: 'EXP_RUN', experimentId: exp.id, jobId: 77 }, 'record_experiment_result', {
    experimentId: exp.id,
    status: 'SUCCESS',
    metrics: [
      { name: 'sum', value: 385 },
      { name: 'time', value: 0.02, unit: 's' },
    ],
    artifacts: ['result.csv', `${exp.dir}/fig/plot.png`, join(p.root, exp.dir, 'result.csv')],
    conclusion: '가설이 맞다',
    verdict: 'SUPPORTED',
    reproduction: { commands: [], environment: [] },
  });
  expect(out).toMatchObject({ isError: false, text: '실험 1 결과를 기록했습니다: DONE, 판정 SUPPORTED' });
  expect(s.experiments.get(exp.id)).toMatchObject({
    status: 'DONE',
    metrics: [
      { name: 'sum', value: 385, unit: null },
      { name: 'time', value: 0.02, unit: 's' },
    ],
    artifacts: [`${exp.dir}/result.csv`, `${exp.dir}/fig/plot.png`],
    conclusion: '가설이 맞다',
  });
});

test('record_experiment_result: FAILURE 는 FAILED', async () => {
  const p = f.project();
  const exp = await running(p.id);
  await callTool(s, { projectId: p.id, kind: 'EXP_RUN', experimentId: exp.id }, 'record_experiment_result', {
    experimentId: exp.id,
    status: 'FAILURE',
    metrics: [],
    artifacts: [],
    conclusion: '설치 실패',
    verdict: 'SUPPORTED',
    reproduction: { commands: [], environment: [] },
  });
  expect(s.experiments.get(exp.id).status).toBe('FAILED');
});

test('record_experiment_result: 폴더 밖 경로, 밖을 가리키는 링크, 없는 파일은 거부한다', async () => {
  const p = f.project();
  const exp = await running(p.id);
  const outside = f.tempDir('ra-out-');
  writeFileSync(join(outside, 'x.csv'), '1');
  symlinkSync(join(outside, 'x.csv'), join(p.root, exp.dir, 'link.csv'));
  const ctx = { projectId: p.id, kind: 'EXP_RUN' as const, experimentId: exp.id };
  const base = {
    experimentId: exp.id,
    status: 'SUCCESS',
    metrics: [],
    conclusion: 'c',
    verdict: 'SUPPORTED',
    reproduction: { commands: [], environment: [] },
  };
  const outsideOut = await callTool(s, ctx, 'record_experiment_result', { ...base, artifacts: ['../../../x.csv'] });
  expect(outsideOut.text).toContain('프로젝트 폴더 안에 있어야 합니다');
  expect((await callTool(s, ctx, 'record_experiment_result', { ...base, artifacts: [join(outside, 'x.csv')] })).text).toContain(
    '프로젝트 폴더 안에',
  );
  expect((await callTool(s, ctx, 'record_experiment_result', { ...base, artifacts: ['link.csv'] })).text).toContain('프로젝트 폴더 안에');
  expect((await callTool(s, ctx, 'record_experiment_result', { ...base, artifacts: ['nope.csv'] })).text).toContain('만든 파일이 없습니다');
  expect(s.experiments.get(exp.id).status).toBe('RUNNING');
});

test('record_experiment_result: 다른 실험 id, 실행 중이 아닌 실험, 숫자 아닌 지표는 거부한다', async () => {
  const p = f.project();
  const exp = await running(p.id);
  await callTool(s, { projectId: p.id, kind: 'EXP_PLAN' }, 'propose_experiment', plan('other'));
  const other = s.experiments.list(p.id).find((e) => e.id !== exp.id)!;
  const base = {
    status: 'SUCCESS',
    metrics: [],
    artifacts: [],
    conclusion: 'c',
    verdict: 'SUPPORTED',
    reproduction: { commands: [], environment: [] },
  };
  expect(
    (
      await callTool(s, { projectId: p.id, kind: 'EXP_RUN', experimentId: exp.id }, 'record_experiment_result', {
        ...base,
        experimentId: other.id,
      })
    ).text,
  ).toContain(`이 실행의 실험은 id ${exp.id}`);
  expect(
    (await callTool(s, { projectId: p.id, kind: 'CHAT' }, 'record_experiment_result', { ...base, experimentId: other.id })).text,
  ).toContain('실행 중(RUNNING)인 실험에만');
  expect(
    (
      await callTool(s, { projectId: p.id, kind: 'EXP_RUN', experimentId: exp.id }, 'record_experiment_result', {
        ...base,
        experimentId: exp.id,
        metrics: [{ name: 'a', value: 'high' }],
      })
    ).isError,
  ).toBe(true);
});
