import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { CsvChartView, CsvView, ErrorBody, ExperimentDetailView, ExperimentView, JobView, TextView } from '../src/api/views.ts';
import { type HttpRig, httpRig } from './support/http.ts';

let rig: HttpRig;
beforeEach(() => {
  rig = httpRig();
});
afterEach(() => rig.close());

const plan = {
  title: 'Squares',
  hypothesis: '1..10 제곱합은 385',
  steps: ['계산', 'CSV 저장'],
  commands: ['python3 sum.py'],
  metrics: ['sum'],
  estimatedMinutes: 1,
};

/** 실행기가 남기는 꼴 그대로 Bash 호출과 결과를 낸다. */
function bash(req: ClaudeRunRequest, id: string, command: string, output: string, ok = true): void {
  req.onActivity?.('TOOL', `Bash ${command}`, JSON.stringify({ toolUseId: id, name: 'Bash', input: { command, description: '계산' } }), {
    toolUseId: id,
  });
  req.onActivity?.('TOOL_RESULT', ok ? `↳ ${output.split('\n')[0]}` : `⚠ Bash 오류: ${output}`, output, { toolUseId: id });
}

async function planned(id: number): Promise<ExperimentView> {
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan);
  });
  const job = await rig.json<JobView>('POST', `/api/projects/${id}/experiments`, { idea: '제곱합 확인' }, 202);
  expect(job.kind).toBe('EXP_PLAN');
  await rig.idle();
  const [exp] = await rig.json<ExperimentView[]>('GET', `/api/projects/${id}/experiments`);
  return exp!;
}

test('새 실험 -> 계획(plan.md) -> 피드백 재계획 -> 승인 -> 실행: 명령 타임라인, 만든 파일, 지표, 결론', async () => {
  const p = await rig.project();
  expect((await rig.call('POST', `/api/projects/${p.id}/experiments`, { idea: ' ' })).status).toBe(400);
  const exp = await planned(p.id);
  expect(exp).toMatchObject({
    no: 1,
    dir: 'experiments/001-squares',
    status: 'PLANNED',
    plan: { steps: ['계산', 'CSV 저장'], estimatedMinutes: 1 },
  });

  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', { ...plan, steps: ['계산과 저장을 한 줄로'] });
  });
  expect((await rig.json<JobView>('POST', `/api/experiments/${exp.id}/feedback`, { text: '한 줄로 줄여 줘' }, 202)).kind).toBe('EXP_PLAN');
  await rig.idle();
  expect((await rig.json<ExperimentDetailView>('GET', `/api/experiments/${exp.id}`)).experiment.plan.steps).toEqual([
    '계산과 저장을 한 줄로',
  ]);

  rig.respond(async (req, tools) => {
    const dir = join(req.cwd, 'experiments/001-squares');
    bash(req, 'b1', 'python3 -c "print(sum(i*i for i in range(1,11)))" > result.csv', '');
    writeFileSync(join(dir, 'result.csv'), 'sum\n385\n');
    writeFileSync(join(dir, 'chart.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    bash(req, 'b2', 'cat missing.txt', 'cat: missing.txt: No such file', false);
    await tools.call('mcp__research__record_experiment_result', {
      experimentId: exp.id,
      status: 'SUCCESS',
      metrics: [{ name: 'sum', value: 385 }],
      artifacts: ['result.csv', 'chart.svg'],
      conclusion: '가설대로 385',
      verdict: 'SUPPORTED',
      reproduction: { commands: [], environment: [] },
    });
  });
  const run = await rig.json<JobView>('POST', `/api/experiments/${exp.id}/approve`, undefined, 202);
  expect(run.kind).toBe('EXP_RUN');
  await rig.idle();

  const detail = await rig.json<ExperimentDetailView>('GET', `/api/experiments/${exp.id}`);
  expect(detail.experiment).toMatchObject({
    status: 'DONE',
    runJobId: run.id,
    metrics: [{ name: 'sum', value: 385, unit: null }],
    conclusion: '가설대로 385',
  });
  expect(detail.experiment.artifacts).toEqual(['experiments/001-squares/result.csv', 'experiments/001-squares/chart.svg']);
  expect(detail.commands.map((c) => [c.command.slice(0, 9), c.ok, c.description])).toEqual([
    ['python3 -', true, '계산'],
    ['cat missi', false, '계산'],
  ]);
  expect(detail.commands[1]?.outputTail).toBe('cat: missing.txt: No such file');
  expect(detail.files.map((f) => [f.name, f.kind]).sort()).toEqual([
    ['chart.svg', 'image'],
    ['plan.md', 'text'],
    ['result.csv', 'csv'],
    ['result.md', 'text'],
  ]);
  expect(detail.runJob?.status).toBe('DONE');
  expect(detail.runBlocked).toBeNull();

  const csv = await rig.json<CsvView>('GET', `/api/projects/${p.id}/csv?path=${encodeURIComponent('experiments/001-squares/result.csv')}`);
  expect(csv).toEqual({ rows: [['sum'], ['385']], truncated: false });
  const at = (route: string, path: string) => `/api/projects/${p.id}/${route}?path=${encodeURIComponent(path)}`;
  expect(await rig.json<CsvChartView>('GET', at('csv-chart', 'experiments/001-squares/result.csv'))).toEqual({
    x: null,
    lines: [],
    truncated: false,
  });
  const text = await rig.json<TextView>('GET', at('text', 'experiments/001-squares/plan.md'));
  expect(text).toMatchObject({ part: 'all' });
  expect(text.text).toContain('Squares');
  expect((await rig.call('GET', at('text', '../../etc/passwd'))).status).toBe(400);
  expect((await rig.call('GET', at('csv-chart', 'experiments/001-squares/plan.md'))).status).toBe(400);
  const svg = await rig.call('GET', `/api/projects/${p.id}/file?path=${encodeURIComponent('experiments/001-squares/chart.svg')}`);
  expect(svg.headers.get('content-type')).toBe('image/svg+xml');
  expect(svg.headers.get('content-security-policy')).toContain('sandbox');
  expect(svg.headers.get('x-content-type-options')).toBe('nosniff');

  // 판정: Claude 가 남긴 것을 사람이 고친다. 모르는 값은 400
  expect(detail.experiment).toMatchObject({ verdict: 'SUPPORTED', verdictBy: 'CLAUDE' });
  expect(detail.experiment.runInfo?.platform).toBeString();
  const fixed = await rig.json<ExperimentDetailView['experiment']>('POST', `/api/experiments/${exp.id}/verdict`, {
    verdict: 'REFUTED',
  });
  expect(fixed).toMatchObject({ verdict: 'REFUTED', verdictBy: 'USER' });
  expect((await rig.call('POST', `/api/experiments/${exp.id}/verdict`, { verdict: 'MAYBE' })).status).toBe(400);

  // 끝난 실험은 다시 승인, 피드백하지 않는다
  expect((await rig.call('POST', `/api/experiments/${exp.id}/approve`)).status).toBe(400);
  expect((await rig.call('POST', `/api/experiments/${exp.id}/feedback`, { text: '더' })).status).toBe(400);
});

test('파일 내려주기: 폴더 밖(.., 절대 경로, 밖을 가리키는 링크)은 400, 없는 파일 404, 알 수 없는 형식은 내려받기', async () => {
  const p = await rig.project();
  mkdirSync(join(p.root, 'experiments/001-x'), { recursive: true });
  writeFileSync(join(p.root, 'experiments/001-x/model.bin'), 'bin');
  const outside = rig.folder('outside');
  writeFileSync(join(outside, 'secret.txt'), 'secret');
  symlinkSync(join(outside, 'secret.txt'), join(p.root, 'link.txt'));
  const get = (path: string) => rig.call('GET', `/api/projects/${p.id}/file?path=${encodeURIComponent(path)}`);
  expect((await get('../outside/secret.txt')).status).toBe(400);
  expect((await get(join(outside, 'secret.txt'))).status).toBe(400);
  expect((await get('link.txt')).status).toBe(400);
  expect((await get('none.png')).status).toBe(404);
  const bin = await get('experiments/001-x/model.bin');
  expect(bin.status).toBe(200);
  expect(bin.headers.get('content-disposition')).toStartWith('attachment;');
  expect((await rig.call('GET', `/api/projects/${p.id}/csv?path=experiments/001-x/model.bin`)).status).toBe(400);
});

test('재계획이 줄에 있거나 도는 중이면 승인을 409로 거부한다(재계획이 버려지고 옛 계획으로 돌지 않게)', async () => {
  const p = await rig.project();
  const exp = await planned(p.id);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  rig.respond(async (_req, tools) => {
    await gate;
    await tools.call('mcp__research__propose_experiment', { ...plan, steps: ['고친 단계'] });
  });
  await rig.json<JobView>('POST', `/api/experiments/${exp.id}/feedback`, { text: '단계를 줄여 줘' }, 202);
  const res = await rig.call('POST', `/api/experiments/${exp.id}/approve`);
  expect(res.status).toBe(409);
  expect(((await res.json()) as ErrorBody).result).toContain('재계획');
  release();
  await rig.idle();
  const after = await rig.json<ExperimentDetailView>('GET', `/api/experiments/${exp.id}`);
  expect(after.experiment).toMatchObject({ status: 'PLANNED', plan: { steps: ['고친 단계'] } });
  expect((await rig.call('POST', `/api/experiments/${exp.id}/approve`)).status).toBe(202);
});

test('계획 버리기, Windows면 승인 거부와 이유', async () => {
  const p = await rig.project();
  const exp = await planned(p.id);
  expect((await rig.json<ExperimentView>('POST', `/api/experiments/${exp.id}/discard`, undefined, 200)).status).toBe('ABORTED');

  await rig.close();
  rig = httpRig({ windows: true });
  const q = await rig.project();
  const other = await planned(q.id);
  const res = await rig.call('POST', `/api/experiments/${other.id}/approve`);
  expect(res.status).toBe(400);
  expect(((await res.json()) as ErrorBody).result).toContain('Windows에서는 실험을 실행하지 않습니다');
  const detail = await rig.json<ExperimentDetailView>('GET', `/api/experiments/${other.id}`);
  expect(detail.runBlocked).toContain('샌드박스');
  expect(detail.experiment.status).toBe('PLANNED');
});
