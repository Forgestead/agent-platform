import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import pkg from '../package.json' with { type: 'json' };
import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { CHAT_RUN_WINDOWS_REASON } from '../src/api/research.ts';
import type {
  CarryView,
  ErrorBody,
  OverviewView,
  ProjectView,
  ResearchMdView,
  StudyResults,
  SystemView,
  TodoView,
} from '../src/api/views.ts';
import { experimentDir } from '../src/experiment/plan-md.ts';
import { type HttpRig, httpRig } from './support/http.ts';

let rig: HttpRig;
beforeEach(() => {
  rig = httpRig();
});
afterEach(() => rig.close());

test('등록: 실제 경로로, 같은 폴더 거부, 없는 폴더와 파일 거부, 폴더가 없어지면 missing', async () => {
  const dir = rig.folder();
  const created = await rig.json<{ project: ProjectView; job: null }>('POST', '/api/projects', { path: dir }, 201);
  expect(created.project).toMatchObject({ name: 'study', root: realpathSync(dir), stage: 'TOPIC', missing: false });
  expect(created.job).toBeNull();
  expect(created.project.allowedDomains).toContain('pypi.org');

  const again = await rig.call('POST', '/api/projects', { path: `${dir}/` });
  expect(again.status).toBe(400);
  expect(((await again.json()) as ErrorBody).result).toContain('이미 등록');
  expect((await rig.call('POST', '/api/projects', { path: join(dir, 'none') })).status).toBe(400);
  writeFileSync(join(dir, 'f.txt'), 'x');
  expect((await rig.call('POST', '/api/projects', { path: join(dir, 'f.txt') })).status).toBe(400);
  expect((await rig.call('POST', '/api/projects', { path: 'relative/dir' })).status).toBe(400);
  expect((await rig.call('POST', '/api/projects', {})).status).toBe(400);

  rmSync(dir, { recursive: true });
  const list = await rig.json<ProjectView[]>('GET', '/api/projects');
  expect(list.map((p) => p.missing)).toEqual([true]);
});

test('등록하며 개요 초안을 고르면 OVERVIEW 작업을 접수하고, 끝나면 질문 한 줄을 다시 뽑는다', async () => {
  const dir = rig.folder();
  rig.respond((req) => {
    writeFileSync(join(req.cwd, 'RESEARCH.md'), '# 연구\n\n## 연구 질문\n작은 모델로 긴 문맥을 다룰 수 있는가\n');
  });
  const created = await rig.json<{ project: ProjectView; job: { kind: string } }>(
    'POST',
    '/api/projects',
    { path: dir, name: '긴 문맥', overview: true },
    201,
  );
  expect(created.job.kind).toBe('OVERVIEW');
  await rig.idle();
  const overview = await rig.json<OverviewView>('GET', `/api/projects/${created.project.id}/overview`);
  expect(overview.project.question).toBe('작은 모델로 긴 문맥을 다룰 수 있는가');
  expect(overview.timeline.map((t) => [t.kind, t.status])).toEqual([['OVERVIEW', 'DONE']]);
});

test('이름과 허용 도메인 고치기, 잘못된 도메인 거부, 등록 지우기', async () => {
  const p = await rig.project();
  const renamed = await rig.json<ProjectView>(
    'PATCH',
    `/api/projects/${p.id}`,
    { name: '새 이름', allowedDomains: ['Example.org', 'example.org', 'pypi.org'] },
    200,
  );
  expect(renamed).toMatchObject({ name: '새 이름', allowedDomains: ['example.org', 'pypi.org'] });
  const bad = await rig.call('PATCH', `/api/projects/${p.id}`, { allowedDomains: ['http://x.org'] });
  expect(bad.status).toBe(400);
  await rig.json('DELETE', `/api/projects/${p.id}`, undefined, 200);
  expect(await rig.json<unknown[]>('GET', '/api/projects')).toEqual([]);
  expect((await rig.call('GET', `/api/projects/${p.id}/overview`)).status).toBe(404);
});

test('셸이 더 읽을 홈 경로: 처음엔 비었고, ~/ 꼴로 다듬어 저장, 비밀 자리와 겹치거나 홈 밖이면 400', async () => {
  const p = await rig.project();
  const [fresh] = await rig.json<ProjectView[]>('GET', '/api/projects');
  expect(fresh?.shellReadPaths).toEqual([]);
  const saved = await rig.json<ProjectView>(
    'PATCH',
    `/api/projects/${p.id}`,
    { shellReadPaths: ['~/datasets/', `${homedir()}/models`, '~/datasets'] },
    200,
  );
  expect(saved.shellReadPaths).toEqual(['~/datasets', '~/models']);
  for (const bad of [['~/.ssh'], ['~/.config'], ['/opt/data'], ['~/'], 'x']) {
    expect((await rig.call('PATCH', `/api/projects/${p.id}`, { shellReadPaths: bad })).status, JSON.stringify(bad)).toBe(400);
  }
  // 거부되면 앞 값이 그대로
  const [listed] = await rig.json<ProjectView[]>('GET', '/api/projects');
  expect(listed?.shellReadPaths).toEqual(['~/datasets', '~/models']);
  expect((await rig.json<ProjectView>('PATCH', `/api/projects/${p.id}`, { shellReadPaths: [] }, 200)).shellReadPaths).toEqual([]);
});

test('RESEARCH.md 보기와 고치기: 질문 한 줄을 다시 뽑는다', async () => {
  const p = await rig.project();
  expect(await rig.json<ResearchMdView>('GET', `/api/projects/${p.id}/research-md`)).toEqual({ exists: false, text: '' });
  const saved = await rig.json<ResearchMdView>('PUT', `/api/projects/${p.id}/research-md`, { text: '## Question\nDoes X help Y?' }, 200);
  expect(saved).toEqual({ exists: true, text: '## Question\nDoes X help Y?\n' });
  const list = await rig.json<ProjectView[]>('GET', '/api/projects');
  expect(list[0]?.question).toBe('Does X help Y?');
});

test('단계 바꾸기와 잘못된 단계', async () => {
  const p = await rig.project();
  expect((await rig.json<ProjectView>('PUT', `/api/projects/${p.id}/stage`, { stage: 'EXPERIMENT' }, 200)).stage).toBe('EXPERIMENT');
  expect((await rig.call('PUT', `/api/projects/${p.id}/stage`, { stage: 'DONE' })).status).toBe(400);
});

test('할 일: 직접 추가, 체크, 지우기, 빈 글 거부. 현황 숫자와 목록에 나온다', async () => {
  const p = await rig.project();
  const todo = await rig.json<TodoView>('POST', `/api/projects/${p.id}/todos`, { text: '  관련 연구 3편 더 읽기 ' }, 201);
  expect(todo).toMatchObject({ text: '관련 연구 3편 더 읽기', done: false, origin: 'USER' });
  expect((await rig.call('POST', `/api/projects/${p.id}/todos`, { text: ' ' })).status).toBe(400);
  expect((await rig.call('POST', `/api/projects/${p.id}/todos`, { text: 'x'.repeat(201) })).status).toBe(400);
  expect((await rig.json<TodoView>('PATCH', `/api/todos/${todo.id}`, { done: true }, 200)).done).toBe(true);
  expect((await rig.call('PATCH', `/api/todos/${todo.id}`, { done: 'yes' })).status).toBe(400);
  const overview = await rig.json<OverviewView>('GET', `/api/projects/${p.id}/overview`);
  expect(overview.todos.map((t) => t.done)).toEqual([true]);
  await rig.json('DELETE', `/api/todos/${todo.id}`, undefined, 200);
  expect((await rig.call('DELETE', `/api/todos/${todo.id}`)).status).toBe(404);
});

test('현황의 「내 차례」: 승인을 기다리는 실험, 대기 후보 수, 분석 실패한 참고 문헌', async () => {
  const p = await rig.project();
  const empty = await rig.json<OverviewView>('GET', `/api/projects/${p.id}/overview`);
  expect(empty.waiting).toEqual({ experiments: [], runs: [], candidates: 0, failedReferences: [] });

  const plan = (title: string) => ({ title, hypothesis: 'h', steps: ['s'], commands: [], metrics: ['acc'], estimatedMinutes: 3 });
  const candidate = (title: string, url: string) => ({
    title,
    authors: [],
    year: null,
    venue: null,
    url,
    pdfUrl: null,
    summary: 's',
    reason: 'r',
    relevance: 3,
  });
  const second = rig.s.experiments.propose(p.id, plan('Second'));
  const first = rig.s.experiments.propose(p.id, plan('Third'));
  const approved = rig.s.experiments.propose(p.id, plan('Approved'));
  rig.s.experiments.approve(approved.id);
  rig.s.experiments.discard(rig.s.experiments.propose(p.id, plan('Dropped')).id);
  rig.s.candidates.record(p.id, candidate('A', 'https://a.org/1'));
  rig.s.candidates.record(p.id, candidate('B', 'https://a.org/2'));
  const bad = rig.s.references.addPdf(p.id, 'bad.pdf', tinyPdf(['x']));
  rig.s.references.setStatus(bad.id, 'FAILED', '분석 기록 없이 끝났습니다.');
  rig.s.references.addPdf(p.id, 'waiting.pdf', tinyPdf(['y']));

  const o = await rig.json<OverviewView>('GET', `/api/projects/${p.id}/overview`);
  // 승인 대기는 계획 상태만(승인한 것, 버린 것은 뺀다), 번호순
  expect(o.waiting.experiments).toEqual([
    { id: second.id, no: 1, title: 'Second' },
    { id: first.id, no: 2, title: 'Third' },
  ]);
  expect(o.waiting.candidates).toBe(2);
  expect(o.waiting.failedReferences).toEqual([{ id: bad.id, title: 'bad' }]);
});

test('「내 차례」: 재계획이 줄에 있거나 도는 실험은 승인 대기에서 뺀다(끝나면 다시 센다)', async () => {
  const p = await rig.project();
  const exp = rig.s.experiments.propose(p.id, {
    title: 'Replan',
    hypothesis: 'h',
    steps: ['s'],
    commands: [],
    metrics: ['acc'],
    estimatedMinutes: 3,
  });
  const other = rig.s.experiments.propose(p.id, {
    title: 'Other',
    hypothesis: 'h',
    steps: ['s'],
    commands: [],
    metrics: ['acc'],
    estimatedMinutes: 3,
  });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  rig.respond(async () => {
    await gate;
  });
  await rig.json('POST', `/api/experiments/${exp.id}/feedback`, { text: '단계를 줄여 줘' }, 202);
  const during = await rig.json<OverviewView>('GET', `/api/projects/${p.id}/overview`);
  expect(during.waiting.experiments).toEqual([{ id: other.id, no: 2, title: 'Other' }]);
  release();
  await rig.idle();
  const after = await rig.json<OverviewView>('GET', `/api/projects/${p.id}/overview`);
  expect(after.waiting.experiments.map((e) => e.id)).toEqual([exp.id, other.id]);
});

test('현황: 숫자 타일, 발견(출처 이름), 지표 시리즈, 활동의 기록 수', async () => {
  const p = await rig.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__record_finding', { text: '긴 문맥에서 정확도가 떨어진다', sourceKind: 'CHAT' });
    await tools.call('mcp__research__add_todo', { text: '기준선 실험' });
    await tools.call('mcp__research__propose_experiment', {
      title: 'Base',
      hypothesis: 'h',
      steps: ['s'],
      commands: [],
      metrics: ['acc'],
      estimatedMinutes: 3,
    });
  });
  const turn = await rig.json<{ jobId: number }>('POST', `/api/projects/${p.id}/chat`, { message: '정리해 줘' }, 202);
  await rig.idle();
  const exp = rig.s.experiments.list(p.id)[0]!;
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__record_experiment_result', {
      experimentId: exp.id,
      status: 'SUCCESS',
      metrics: [
        { name: 'acc', value: 0.81, unit: '%' },
        { name: 'loss', value: 0.4 },
      ],
      artifacts: [],
      conclusion: '좋다',
      verdict: 'SUPPORTED',
      reproduction: { commands: [], environment: [] },
    });
    await tools.call('mcp__research__record_finding', { text: '기준선이 0.81', sourceKind: 'EXPERIMENT', sourceId: String(exp.id) });
  });
  await rig.json('POST', `/api/experiments/${exp.id}/approve`, undefined, 202);
  await rig.idle();
  const o = await rig.json<OverviewView>('GET', `/api/projects/${p.id}/overview`);
  expect(o.counts).toEqual({
    referencesDone: 0,
    referencesTotal: 0,
    candidatesPending: 0,
    experimentsDone: 1,
    experimentsFailed: 0,
    experimentsActive: 0,
    findings: 2,
  });
  // 화면은 「대화 · 정리해 줘」, 「실험 · 001 Base」처럼 출처 종류를 앞에 붙인다: 이름에는 종류를 다시 넣지 않는다
  const byText = (text: string) => o.findings.find((x) => x.text === text);
  expect(byText('긴 문맥에서 정확도가 떨어진다')).toMatchObject({
    sourceKind: 'CHAT',
    sourceId: String(turn.jobId),
    sourceLabel: '정리해 줘',
  });
  expect(byText('기준선이 0.81')).toMatchObject({ sourceKind: 'EXPERIMENT', sourceLabel: '001 Base' });
  expect(o.metrics.names).toEqual(['acc', 'loss']);
  expect(o.metrics.experiments).toEqual([
    {
      id: exp.id,
      no: 1,
      title: 'Base',
      status: 'DONE',
      metrics: [
        { name: 'acc', value: 0.81, unit: '%' },
        { name: 'loss', value: 0.4, unit: null },
      ],
    },
  ]);
  expect(o.timeline.map((t) => [t.kind, t.records])).toEqual([
    // 실행이 끝나면 다른 세션의 검증이 저절로 돈다(이 대본은 검증 기록을 남기지 않는다)
    ['EXP_VERIFY', {}],
    ['EXP_RUN', { record_experiment_result: 1, record_finding: 1 }],
    ['CHAT_RUN', { record_finding: 1, add_todo: 1, propose_experiment: 1 }],
  ]);
});

test('시스템: 이름, 버전, 실험 실행과 대화 「실행」 가능 여부(Windows, 샌드박스 도구 없음이면 이유)', async () => {
  expect(await rig.json<SystemView>('GET', '/api/system/status')).toMatchObject({
    name: 'Research Agent',
    version: pkg.version,
    expRunBlocked: null,
    chatRunBlocked: null,
    model: 'haiku',
  });
  await rig.close();
  rig = httpRig({ windows: true });
  const win = await rig.json<SystemView>('GET', '/api/system/status');
  expect(win.expRunBlocked).toContain('Windows에서는 실험을 실행하지 않습니다');
  expect(win.chatRunBlocked).toBe(CHAT_RUN_WINDOWS_REASON);
  await rig.close();
  // Linux 에 bubblewrap, socat 이 없으면: 둘 다 막고 무엇을 설치할지 보인다
  rig = httpRig({ sandboxMissing: ['bwrap', 'socat'] });
  const linux = await rig.json<SystemView>('GET', '/api/system/status');
  expect(linux.expRunBlocked).toBe(
    '실험을 실행할 수 없습니다: 이 PC에 샌드박스 도구(bwrap, socat)가 없어 셸 명령을 격리할 수 없습니다. 설치한 뒤 다시 시도하세요(sudo apt-get install bubblewrap socat).',
  );
  expect(linux.chatRunBlocked).toBe(
    '대화의 「실행」을 쓸 수 없습니다: 이 PC에 샌드박스 도구(bwrap, socat)가 없어 셸 명령을 격리할 수 없습니다. 설치한 뒤 다시 시도하세요(sudo apt-get install bubblewrap socat). 「웹」은 됩니다.',
  );
  const p = await rig.project();
  const res = await rig.call('POST', `/api/projects/${p.id}/chat`, { message: '돌려 줘', mode: 'RUN' });
  expect(res.status).toBe(400);
  expect(((await res.json()) as ErrorBody).result).toBe(linux.chatRunBlocked ?? '');
});

test('접근 보호: 다른 Origin의 상태 변경과 허용되지 않은 Host는 403', async () => {
  const dir = rig.folder();
  const foreign = await rig.call('POST', '/api/projects', { path: dir }, { origin: 'https://evil.example' });
  expect(foreign.status).toBe(403);
  // core 접근 거부와 앱 오류가 같은 모양이다
  expect(await foreign.json()).toEqual({ ok: false, result: expect.any(String) });
  const own = await rig.call('POST', '/api/projects', { path: dir }, { origin: 'http://127.0.0.1:8780' });
  expect(own.status).toBe(201);
  expect((await rig.call('GET', '/api/projects', undefined, { host: 'evil.example' })).status).toBe(403);
});

test('화면 앱: /와 탭 주소는 index.html, 없는 API는 JSON 404, 없는 정적 파일은 404', async () => {
  expect(await (await rig.call('GET', '/')).text()).toContain('Research Agent');
  expect(await (await rig.call('GET', '/experiments')).text()).toContain('Research Agent');
  const api = await rig.call('GET', '/api/nothing');
  expect(api.status).toBe(404);
  expect(await api.json()).toEqual({ ok: false, result: expect.stringContaining('없는 API') });
  expect((await rig.call('GET', '/assets/none.js')).status).toBe(404);
  expect((await rig.call('GET', '/api/projects/abc/overview')).status).toBe(400);
});

test('다른 플랫폼에 보낼 결과: 끝난 실험과 발견, 있는 그림만 싣는다', async () => {
  const p = await rig.project();
  const get = () => rig.json<StudyResults>('GET', `/api/projects/${p.id}/results`);
  expect(await get()).toMatchObject({ body: '', figures: [] });

  const plan = (title: string) => ({
    title,
    hypothesis: 'LRU 가 빠르다',
    steps: ['a'],
    commands: [],
    metrics: ['p95'],
    estimatedMinutes: 5,
  });
  const done = rig.s.experiments.propose(p.id, plan('캐시 비교'));
  rig.s.experiments.propose(p.id, plan('아직 안 한 실험'));
  rig.s.experiments.approve(done.id);
  rig.s.experiments.markRunning(done.id, 1);
  const dir = join(p.root, experimentDir(done));
  mkdirSync(dir, { recursive: true });
  for (const name of ['plot.png', 'gone.png', 'out.csv']) {
    writeFileSync(join(dir, name), 'x');
  }
  rig.s.experiments.recordResult(p.id, {
    experimentId: done.id,
    status: 'SUCCESS',
    metrics: [{ name: 'p95', value: 12 }],
    conclusion: 'LRU 가 빨랐다',
    verdict: 'SUPPORTED',
    artifacts: ['plot.png', 'gone.png', 'out.csv'],
    reproduction: { commands: ['x'], environment: ['y'] },
  });
  rmSync(join(dir, 'gone.png'));
  const got = await get();
  expect(got.figures).toEqual([`${experimentDir(done)}/plot.png`]);
  expect(got.body).toContain('### 캐시 비교');
  expect(got.body).toContain('- 결론: LRU 가 빨랐다');
  expect(got.body).not.toContain('아직 안 한 실험');
});

test('다음 연구 시작: 고른 질문과 문헌을 이어받고 앞 연구는 그대로 둔다', async () => {
  const before = await rig.project();
  const { s } = rig;
  const kept = s.references.addPdf(before.id, 'lru.pdf', tinyPdf(['LRU']), 'USER', { title: 'LRU 분석', authors: ['Kim, A'], year: 2024 });
  s.references.setMemo(kept.id, '다시 볼 것');
  const lost = s.references.addPdf(before.id, 'gone.pdf', tinyPdf(['gone']));
  rmSync(join(before.root, lost.file!));
  s.harnessStore.addFollowup(before.id, null, '큰 캐시에서 다시 재기', '메모리가 모자랐다');
  s.records.addTodo(before.id, '원고 보내기', 'USER');
  await rig.json('POST', `/api/projects/${before.id}/close`, { as: 'SUBMITTED', note: '' });

  const view = await rig.json<CarryView>('GET', `/api/projects/${before.id}/carry`);
  expect(view).toEqual({
    questions: [
      { kind: 'followup', text: '큰 캐시에서 다시 재기: 메모리가 모자랐다' },
      { kind: 'todo', text: '원고 보내기' },
    ],
    references: 2,
  });

  const path = join(rig.folder(), 'next');
  const carry = { from: before.id, questions: [view.questions[0]!.text], references: true };
  expect((await rig.call('POST', '/api/projects', { path, setup: true, carry: { ...carry, from: 999 } })).status).toBe(404);
  expect(existsSync(path)).toBe(false);
  const { project } = await rig.json<{ project: ProjectView }>('POST', '/api/projects', { path, setup: true, carry }, 201);
  expect(s.records.todos(project.id).map((t) => t.text)).toEqual(carry.questions);
  expect(s.references.list(project.id)).toMatchObject([
    { key: kept.key, title: 'LRU 분석', memo: '다시 볼 것', file: 'references/lru.pdf', status: 'NEW' },
    { file: null, status: 'LINK_ONLY' },
  ]);
  expect(existsSync(join(path, 'references/lru.pdf'))).toBe(true);
  expect(readFileSync(join(path, 'PREVIOUS.md'), 'utf8')).toContain('- 큰 캐시에서 다시 재기');
  expect(readFileSync(join(path, 'PREVIOUS.md'), 'utf8')).not.toContain(before.root);
  expect(s.references.list(before.id)).toHaveLength(2);
  await expect(s.setupFlow.view(project.id)).resolves.toMatchObject({ step: 'BRIEF' });
});
