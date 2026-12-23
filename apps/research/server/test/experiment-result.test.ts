import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { renderResult, RESULT_MD_MARK } from '../src/experiment/result-md.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { callTool, services, type TestServices } from './support/services.ts';

let f: Fixture;
let s: TestServices;
beforeEach(() => {
  f = fixture();
  s = services(f);
});
afterEach(() => f.cleanup());

const plan = {
  title: 'Sum of Squares',
  hypothesis: '1~10 제곱합은 385 다',
  steps: ['계산'],
  commands: ['python3 sum.py'],
  metrics: ['sum'],
  estimatedMinutes: 1,
};
const DIR = 'experiments/001-sum-of-squares';

/** 계획 -> 승인 -> 실행 중. */
function running(projectId: number): number {
  const exp = s.experiments.propose(projectId, plan);
  s.experiments.approve(exp.id);
  s.experiments.markRunning(exp.id, 9);
  return exp.id;
}

const result = (experimentId: number) => ({
  experimentId,
  status: 'SUCCESS',
  verdict: 'REFUTED',
  metrics: [{ name: 'sum | total', value: 384, unit: '' }],
  artifacts: ['out.csv'],
  conclusion: '384 가 나와 가설과 다르다',
  reproduction: { commands: ['python3 sum.py --seed 7'], environment: ['python 3.11.6', 'numpy 1.26.4'], seed: ' 7 ' },
});

test('실행 시작이 git 커밋과 OS 를 적고, 결과 기록이 판정, 재현 정보를 남기고 result.md 를 쓴다', async () => {
  const p = f.project();
  const id = running(p.id);
  expect(s.experiments.get(id).runInfo).toEqual({ gitCommit: 'a'.repeat(40), gitDirty: false, platform: 'test x64' });
  writeFileSync(join(p.root, DIR, 'out.csv'), 'sum\n384\n');
  const out = await callTool(s, { projectId: p.id, kind: 'EXP_RUN', experimentId: id }, 'record_experiment_result', result(id));
  expect(out).toMatchObject({ isError: false, text: '실험 1 결과를 기록했습니다: DONE, 판정 REFUTED' });
  expect(s.experiments.get(id)).toMatchObject({
    status: 'DONE',
    verdict: 'REFUTED',
    verdictBy: 'CLAUDE',
    reproduction: { commands: ['python3 sum.py --seed 7'], environment: ['python 3.11.6', 'numpy 1.26.4'], seed: '7' },
  });
  const md = readFileSync(join(p.root, DIR, 'result.md'), 'utf8');
  expect(md.split('\n')[0]).toBe(RESULT_MD_MARK);
  expect(md).toContain('# 실험 001 결과: Sum of Squares');
  expect(md).toContain('- 상태: 완료');
  expect(md).toContain('- 가설 판정: 반박');
  expect(md).toContain('| sum \\| total | 384 |  |');
  expect(md).toContain('- [out.csv](<out.csv>)');
  expect(md).toContain('```bash\npython3 sum.py --seed 7\n```');
  expect(md).toContain('- python 3.11.6');
  expect(md).toContain('- 난수 시드: 7');
  expect(md).toContain(`- 프로젝트 커밋: ${'a'.repeat(40)}`);
  expect(md).toContain('- OS: test x64');
});

test('판정과 재현 정보가 없거나 판정 값이 틀리면 기록하지 않는다', async () => {
  const p = f.project();
  const id = running(p.id);
  writeFileSync(join(p.root, DIR, 'out.csv'), '1');
  const ctx = { projectId: p.id, kind: 'EXP_RUN' as const, experimentId: id };
  const { verdict: _v, ...noVerdict } = result(id);
  const { reproduction: _r, ...noRepro } = result(id);
  expect((await callTool(s, ctx, 'record_experiment_result', noVerdict)).isError).toBe(true);
  expect((await callTool(s, ctx, 'record_experiment_result', noRepro)).isError).toBe(true);
  expect((await callTool(s, ctx, 'record_experiment_result', { ...result(id), verdict: 'MAYBE' })).isError).toBe(true);
  expect(s.experiments.get(id).status).toBe('RUNNING');
  expect(existsSync(join(p.root, DIR, 'result.md'))).toBe(false);
});

test('result.md 를 못 써도(링크) 기록은 남고 도구 답에 이유가 붙는다', async () => {
  const p = f.project();
  const id = running(p.id);
  writeFileSync(join(p.root, DIR, 'out.csv'), '1');
  const outside = f.tempDir('ra-out-');
  symlinkSync(join(outside, 'x.md'), join(p.root, DIR, 'result.md'));
  const out = await callTool(s, { projectId: p.id, kind: 'EXP_RUN', experimentId: id }, 'record_experiment_result', result(id));
  expect(out.isError).toBe(false);
  expect(out.text).toContain(`단, ${DIR}/result.md 를 쓰지 못했습니다`);
  expect(s.experiments.get(id).status).toBe('DONE');
  expect(existsSync(join(outside, 'x.md'))).toBe(false);
});

test('사람이 판정을 고치면 USER 로 남고 result.md 를 다시 쓴다. 끝나지 않은 실험은 거부', () => {
  const p = f.project();
  const id = running(p.id);
  expect(() => s.experiments.setVerdict(id, 'SUPPORTED')).toThrow('끝난 실험(완료, 실패)에만');
  writeFileSync(join(p.root, DIR, 'out.csv'), '1');
  s.experiments.recordResult(p.id, { ...result(id), status: 'SUCCESS', verdict: 'REFUTED' });
  expect(s.experiments.setVerdict(id, 'INCONCLUSIVE')).toMatchObject({ verdict: 'INCONCLUSIVE', verdictBy: 'USER' });
  expect(readFileSync(join(p.root, DIR, 'result.md'), 'utf8')).toContain('- 가설 판정: 불확실 (사람이 고침)');
});

test('기록 없이 끝난 실행도 result.md 를 남기고, 실행 전에 닫힌 실험은 남기지 않는다', () => {
  const p = f.project();
  const id = running(p.id);
  s.experiments.closeRun(id, 'FAILED', '결과 기록 없이 끝났습니다');
  const md = readFileSync(join(p.root, DIR, 'result.md'), 'utf8');
  expect(md).toContain('- 상태: 실패');
  expect(md).toContain('- 가설 판정: (없음)');
  expect(md).toContain('결과 기록 없이 끝났습니다');
  expect(md).toContain('결과를 다시 내는 명령(실험 폴더에서 차례로):\n\n(기록 없음)');

  const other = s.experiments.propose(p.id, { ...plan, title: 'Queued' });
  s.experiments.approve(other.id);
  s.experiments.closeRun(other.id, 'ABORTED', '줄에서 중단');
  expect(existsSync(join(p.root, 'experiments/002-queued/result.md'))).toBe(false);
});

test('renderResult: 명령 안의 backtick 보다 긴 울타리, 실험 폴더 밖 파일 링크, git 저장소가 아닌 폴더', () => {
  const md = renderResult({
    no: 3,
    slug: 'x',
    title: 't',
    hypothesis: 'h',
    status: 'DONE',
    verdict: 'SUPPORTED',
    verdictBy: 'CLAUDE',
    metrics: [],
    artifacts: ['experiments/003-x/a.png', 'data/raw.csv'],
    conclusion: 'c',
    reproduction: { commands: ['echo ```'], environment: [], seed: null },
    runInfo: { gitCommit: null, gitDirty: null, platform: 'linux x64' },
    startedAt: new Date('2026-12-20T01:00:00Z'),
    finishedAt: new Date('2026-12-20T02:05:00Z'),
  });
  expect(md).toContain('````bash\necho ```\n````');
  expect(md).toContain('- [a.png](<a.png>)');
  expect(md).toContain('- [../../data/raw.csv](<../../data/raw.csv>)');
  expect(md).toContain('- 프로젝트 커밋: (git 저장소 아님)');
  expect(md).toContain('- 시작: 2026-12-20 01:00 UTC, 끝: 2026-12-20 02:05 UTC (1시간 5분)');
});

test('실험 폴더가 지워졌어도 결과 기록은 폴더를 다시 만들어 result.md 를 쓴다', async () => {
  const p = f.project();
  const id = running(p.id);
  rmSync(join(p.root, DIR), { recursive: true });
  const out = await callTool(s, { projectId: p.id, kind: 'EXP_RUN', experimentId: id }, 'record_experiment_result', {
    ...result(id),
    artifacts: [],
  });
  expect(out.isError).toBe(false);
  expect(existsSync(join(p.root, DIR, 'result.md'))).toBe(true);
});
