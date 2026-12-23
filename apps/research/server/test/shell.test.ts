import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PlanUsage } from '@forgestead/agent-core/api/usage.ts';
import { contrast, readTokenBlocks } from '@forgestead/agent-core/product/tokens.ts';
import { parseManifest, parseStatus } from '@forgestead/contract/parse.ts';
import { blockedOnPhone } from '@forgestead/contract/phone.ts';
import type { Status } from '@forgestead/contract/status.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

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

test('상태: 승인할 계획과 연구실 승인은 내 차례, 끝난 작업은 알림', async () => {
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
    ['규칙 추가', '연구실 승인', '배치 연구', `/lab?project=${p.id}`],
    ['실험 01: 배치 크기', '실험 계획 승인', '배치 연구', `/experiments?project=${p.id}&id=${exp.id}`],
  ]);
  expect(found.notices.map((n) => [n.title, n.level, n.push])).toEqual([['표 정리 사람 판단 필요', 'warn', '연구실 판단']]);

  r.s.harnessStore.decideApproval(approval.id, true, null);
  r.s.experiments.approve(exp.id);
  expect((await status()).turns).toEqual([]);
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
