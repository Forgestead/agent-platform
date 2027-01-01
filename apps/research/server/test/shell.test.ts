import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PlanUsage } from '@forgestead/agent-core/api/usage.ts';
import { contrast, readTokenBlocks } from '@forgestead/agent-core/product/tokens.ts';
import { parseManifest, parseSearch, parseStatus } from '@forgestead/contract/parse.ts';
import { blockedOnPhone } from '@forgestead/contract/phone.ts';
import type { SearchResult } from '@forgestead/contract/search.ts';
import type { Status } from '@forgestead/contract/status.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { Services } from '../src/boot/services.ts';
import { manifest } from '../src/shell/manifest.ts';
import { shellStatus } from '../src/shell/status.ts';
import { type HttpRig, httpRig } from './support/http.ts';

let r: HttpRig;
beforeEach(() => {
  r = httpRig();
});
afterEach(() => r.close());

const plan = { title: '배치 크기', hypothesis: 'h', steps: ['a'], commands: [], metrics: ['acc'], estimatedMinutes: 5 };

async function status(): Promise<Status> {
  const parsed = parseStatus(await r.json('GET', '/api/shell/status', undefined, 200));
  if (!parsed.ok) {
    throw new Error(parsed.problems.join('\n'));
  }
  return parsed.value;
}

test('소개서는 약속을 지키고, 폰에서 폴더 등록과 설정을 막고 일은 연다', async () => {
  const parsed = parseManifest(await r.json('GET', '/api/shell/manifest', undefined, 200));
  if (!parsed.ok) {
    throw new Error(parsed.problems.join('\n'));
  }
  expect(parsed.value).toMatchObject({ id: 'research', label: '연구', version: r.s.config.version });
  const blocked = (method: string, path: string): boolean => blockedOnPhone(parsed.value.phone, method, path);
  for (const path of ['/api/maintain/ask', '/api/system/restart', '/api/projects', '/api/projects/3', '/api/projects/3/harness']) {
    expect([path, blocked('POST', path)]).toEqual([path, true]);
  }
  for (const path of ['/api/projects/3/chat', '/api/experiments/3/approve', '/api/projects/3/harness/say', '/api/jobs/3/abort']) {
    expect([path, blocked('POST', path)]).toEqual([path, false]);
  }
  expect(blocked('GET', '/api/projects')).toBe(false);
});

test('상태: 승인할 계획과 연구 결정은 내 차례, 끝난 작업은 알림', async () => {
  const p = await r.project('배치 연구');
  expect(await status()).toMatchObject({ health: { state: 'ok' }, turns: [], jobs: [], notices: [] });
  const exp = r.s.experiments.propose(p.id, plan);
  const ask = { projectId: p.id, taskId: null, kind: 'rule' as const, title: '규칙 추가', reason: 'r', proposal: 'p' };
  const approval = r.s.harnessStore.addApproval(ask);
  const task = r.s.harnessStore.createTask({
    projectId: p.id,
    role: 'analysis',
    title: '표 정리',
    goal: 'g',
    claims: [],
    acceptance: 'a',
    approvalId: null,
  });
  r.s.harnessStore.setState(task.id, 'ESCALATED');

  const found = await status();
  expect(found.turns.map((t) => [t.title, t.ask, t.place, t.href]).sort()).toEqual([
    ['규칙 추가', '연구 결정', '배치 연구', `/?project=${p.id}&decide=approval-${approval.id}`],
    ['실험 01: 배치 크기', '실험 계획 승인', '배치 연구', `/experiments?project=${p.id}&id=${exp.id}`],
  ]);
  expect(found.notices.map((n) => [n.title, n.level, n.push])).toEqual([['표 정리 사람 판단 필요', 'warn', '연구 작업 확인']]);

  r.s.harnessStore.decideApproval(approval.id, true, null);
  r.s.experiments.approve(exp.id);
  expect((await status()).turns).toEqual([]);
});

test('폰으로는 큰 작업의 끝과 실패만 보낸다. 나머지도 끝난 작업으로는 남는다', async () => {
  const p = await r.project('배치 연구');
  const rows = ['ANALYZE', 'COMPARE', 'EXP_PLAN', 'EXP_RUN', 'STATUS'].flatMap((kind, i) =>
    (['DONE', 'FAILED'] as const).map((state, n) => ({
      id: i * 2 + n,
      scope: String(p.id),
      kind,
      title: kind,
      status: state,
      input: {},
      createdAt: new Date(),
    })),
  );
  const jobs = { active: () => [], list: () => rows, planningCheck: () => () => false, queue: r.s.jobs.queue };
  const { notices } = shellStatus({ ...r.s, jobs: jobs as unknown as Services['jobs'] });
  expect(notices.flatMap((n) => (n.push === null ? [] : [n.title])).sort()).toEqual([
    'COMPARE 실패',
    'COMPARE 완료',
    'EXP_PLAN 실패',
    'EXP_RUN 실패',
    'EXP_RUN 완료',
  ]);
  expect(notices.filter((n) => n.pushKind === 'done')).toHaveLength(10);
});

test('상태: 방향 점검이 남긴 질문도 정할 때까지 내 차례다', async () => {
  const p = await r.project('배치 연구');
  const ask = (id: string, answer: { choice: number; at: number } | null) => ({
    id,
    stage: 'HYPOTHESIS' as const,
    claims: [],
    question: `질문 ${id}`,
    finding: 'f',
    recommend: null,
    why: 'w',
    facts: [],
    options: [{ label: '유지', effect: 'e', work: null }],
    detail: '',
    answer,
  });
  r.s.projects.setClaimCheck(p.id, { items: [], asks: [ask('q1', null), ask('q2', { choice: 0, at: 1 })], checkedAt: 1000, compared: 1 });
  expect((await status()).turns.map((t) => [t.title, t.ask, t.href])).toEqual([
    ['질문 q1', '연구 결정', `/?project=${p.id}&decide=ask-q1`],
  ]);
});

test('프로젝트: 연구 단계와 다음 할 일, 자동 진행을 준다. 닫은 연구는 뺀다', async () => {
  const p = await r.project('배치 연구');
  const one = async () => (await status()).projects;
  expect(await one()).toMatchObject([
    {
      title: '배치 연구',
      href: `/?project=${p.id}`,
      step: 0,
      now: null,
      next: { text: '새 연구 시작하기', href: `/start?project=${p.id}`, mine: true },
      auto: 'off',
    },
  ]);
  const exp = r.s.experiments.propose(p.id, plan);
  r.s.projects.setStage(p.id, 'EXPERIMENT');
  r.s.harnessStore.updateSettings(p.id, { auto: 'PAUSED' });
  const [found] = (await one())!;
  expect(found!.steps[found!.step!]).toBe('실험');
  expect(found).toMatchObject({
    next: { text: '실험 계획 승인', href: `/experiments?project=${p.id}&id=${exp.id}`, mine: true },
    auto: 'paused',
  });
  await r.json('POST', `/api/projects/${p.id}/close`, { as: 'DROPPED' }, 200);
  expect(await one()).toEqual([]);
});

test('상태: 도는 작업은 jobs, 끝나면 알림. 대화는 알리지 않는다', async () => {
  const p = await r.project();
  let seen: Status | null = null;
  r.respond(async () => {
    seen = await status();
    return { text: '답' };
  });
  r.s.jobs.status(p.id);
  await r.idle();
  expect(seen!.jobs).toMatchObject([{ title: '현황 정리', state: 'running', place: '시험 연구', href: `/?project=${p.id}` }]);
  r.s.jobs.chat(p.id, '안녕', 'WEB');
  await r.idle();
  const after = await status();
  expect(after.jobs).toEqual([]);
  expect(after.notices).toHaveLength(1);
  expect(after.notices[0]).toMatchObject({ href: `/?project=${p.id}` });
});

test('상태: 사용량 한도로 쉬면 limited', async () => {
  r.s.jobs.queue.pause(new Date(Date.now() + 60_000), '5시간 한도');
  expect((await status()).health).toEqual({ state: 'limited', message: '5시간 한도' });
});

test('한도가 먼저 초기화되면 기다리지 않고 작업 큐를 다시 시작한다. 멈추지 않았으면 그대로다', async () => {
  const p = await r.project('한도 연구');
  r.s.jobs.queue.pause(new Date(Date.now() + 3_600_000), '5시간 한도');
  r.s.jobs.chat(p.id, '안녕', 'WEB');
  await r.idle();
  expect(r.s.jobs.queue.status().queued).toBe(1);
  expect(await r.json('POST', '/api/jobs/resume', undefined, 200)).toMatchObject({ pausedUntil: null, pauseReason: null });
  await r.idle();
  expect(r.s.jobs.queue.status()).toMatchObject({ queued: 0, pausedUntil: null });
  expect((await status()).health.state).toBe('ok');
  await r.json('POST', '/api/jobs/resume', undefined, 200);
});

test('상태: 알고 있는 구독 사용률만 낸다', () => {
  expect(shellStatus(r.s).usage).toBeUndefined();
  const at = '2026-12-23T00:00:00.000Z';
  const five = { percent: 30, resetsAt: at, resetsAtText: null };
  const plan: PlanUsage = { fiveHour: five, sevenDay: null, limits: [], fetchedAt: at, source: 'api' };
  expect(shellStatus({ ...r.s, plan: () => plan }).usage).toEqual({ at, windows: [{ id: '5h', percent: 30, resetsAt: at }] });
});

test('소개서의 포인트 색은 화면의 --accent 와 같고, 글자와 단추로 읽을 수 있다', () => {
  const blocks = readTokenBlocks(readFileSync(join(import.meta.dir, '../../web/src/styles/ui.css'), 'utf8'));
  for (const theme of ['dark', 'light'] as const) {
    const token = (name: string): string => blocks[theme].get(name) ?? '';
    expect(manifest('1.0.0').accent?.[theme]).toBe(token('--accent'));
    expect(contrast(token('--accent'), token('--surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token('--accent'), token('--accent-ink'))).toBeGreaterThanOrEqual(theme === 'light' ? 4.5 : 3);
  }
});

async function search(q: string): Promise<SearchResult> {
  const parsed = parseSearch(await r.json('GET', `/api/shell/search?q=${encodeURIComponent(q)}`, undefined, 200));
  if (!parsed.ok) {
    throw new Error(parsed.problems.join('\n'));
  }
  return parsed.value;
}

test('검색: 문헌, 실험, 발견, 할 일, 대화, 작업을 찾아 그것을 여는 화면으로 보낸다', async () => {
  const p = await r.project('배치 연구');
  const ref = r.s.references.addLinkOnly(p.id, { title: 'Dropout as Regularization', authors: ['Kim'] }, '메모');
  const exp = r.s.experiments.propose(p.id, { ...plan, hypothesis: 'dropout 을 줄이면 빨라진다' });
  r.s.records.addFinding(p.id, { text: 'Dropout 은 0.1 이 낫다', sourceKind: 'CHAT', sourceId: null });
  r.s.records.addTodo(p.id, 'dropout 표 만들기', 'USER');
  const task = r.s.harnessStore.createTask({
    projectId: p.id,
    role: 'analysis',
    title: '표 정리',
    goal: 'dropout 결과를 표로',
    claims: [],
    acceptance: 'a',
    approvalId: null,
  });
  r.respond(() => Promise.resolve({ text: '답: DROPOUT 은 규제 방법입니다' }));
  const chat = r.s.jobs.chat(p.id, '이게 뭐야?', 'WEB');
  await r.idle();

  const found = await search('dropout');
  expect(found.hits.map((h) => [h.kind, h.title, h.href]).sort()).toEqual(
    [
      ['문헌', 'Dropout as Regularization', `/literature?project=${p.id}&ref=${ref.id}`],
      ['실험', '실험 01: 배치 크기', `/experiments?project=${p.id}&id=${exp.id}`],
      ['발견', 'Dropout 은 0.1 이 낫다', `/?project=${p.id}&view=journal`],
      ['할 일', 'dropout 표 만들기', `/?project=${p.id}&show=todos`],
      ['작업', '표 정리', `/?project=${p.id}&task=${task.id}`],
      ['대화', '이게 뭐야?', `/chat?project=${p.id}&job=${chat.id}`],
    ].sort(),
  );
  expect(found.hits.find((h) => h.kind === '실험')?.snippet).toBe('dropout 을 줄이면 빨라진다');
  expect((await search('없는말')).total).toBe(0);
  expect((await search('')).total).toBe(0);
});
