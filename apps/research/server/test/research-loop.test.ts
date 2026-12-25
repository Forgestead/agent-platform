import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PaceHold } from '@forgestead/agent-core/api/auto.ts';
import type { AutoGate } from '@forgestead/agent-core/auto/pace.ts';
import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test';

import type { ApprovalView, LoopView, ManagerMessageView } from '../src/api/harness.ts';
import { claimResults, roundOutcome, stalled } from '../src/harness/loop-progress.ts';
import { editNotes, report, roles, setup as open, submit, tasksOf, type Turn, until } from './support/harness.ts';
import type { HttpRig } from './support/http.ts';

// 한 바퀴마다 진짜 git 으로 작업 트리, 커밋, 병합을 한다
setDefaultTimeout(30_000);

let rig: HttpRig | null = null;
let clock = 0;
afterEach(async () => {
  await rig?.close();
  rig = null;
});

const NOON = new Date(2026, 0, 5, 12).getTime();
const DAY = 24 * 60 * 60_000;

async function setup(pace?: AutoGate) {
  clock = NOON;
  const made = await open({ now: () => clock, ...(pace === undefined ? {} : { pace }) });
  rig = made.r;
  const base = `/api/projects/${made.id}/harness`;
  return {
    ...made,
    loop: () => made.r.json<LoopView>('GET', `${base}/loop`, undefined, 200),
    post: (path: string, body: unknown = {}) => made.r.json<LoopView>('POST', `${base}/${path}`, body, 200),
    patch: (body: unknown) => made.r.json<LoopView>('PATCH', `${base}/loop`, body, 200),
    messages: () => made.r.json<ManagerMessageView[]>('GET', `${base}/messages`),
    approvals: () => made.r.json<ApprovalView[]>('GET', `${base}/approvals`),
  };
}

const assignTo =
  (role: string, claims: string[], out: string[] = []): Turn =>
  async (_q, tools) => {
    out.push(
      JSON.stringify(
        await tools.call('mcp__harness__assign_task', {
          role,
          title: `Work ${claims.join(' ')}`,
          goal: '한다',
          claims,
          acceptance: '된다',
          reason: `${claims.join(', ')}의 근거가 비어 있다`,
          next: ['판정 기준 정하기'],
        }),
      ),
    );
  };
let line = 0;
const note: Turn = (q, tools) => editNotes(`줄 ${++line}`)(q, tools);

/** `done` 이 참이 될 때까지. 바퀴는 작업 줄 밖(PR, 병합)에서도 나아간다. */
const reach = (loop: () => Promise<LoopView>, done: (v: LoopView) => boolean, what: string) => until(loop, done, what);

test('시작하면 스스로 일을 고르고, 하루 한도에서 쉬고, 다음 날 이어 간다', async () => {
  const { r, id, loop, post, patch } = await setup();
  const asked: ClaudeRunRequest[] = [];
  const pick: Turn = async (q, tools) => {
    asked.push(q);
    await assignTo('writer', ['H2'])(q, tools);
  };
  r.respond(roles({ manager: Array(5).fill(pick), worker: Array(5).fill(note), verifier: Array(5).fill(report('pass')) }));
  expect((await loop()).mode).toBe('OFF');
  await patch({ dailyRounds: 2 });
  await post('loop/start');
  const rested = await reach(loop, (v) => v.hold !== null, '한도');
  expect(rested).toMatchObject({ mode: 'ON', usedToday: 2, hold: { kind: 'limit' }, next: ['판정 기준 정하기'], current: null });
  expect(rested.recent[0]).toMatchObject({ no: 2, trigger: 'auto', reason: 'H2의 근거가 비어 있다', claims: ['H2'], outcome: 'skip' });
  expect(await tasksOf(r, id)).toHaveLength(2);
  // 스스로 고르는 차례는 기록에서 새로 시작하고, 앞 바퀴의 결과를 안다
  expect(asked.map((q) => q.resumeSessionId)).toEqual([null, null]);
  expect(asked[1]?.prompt).toContain('병합됐습니다');
  expect(asked[1]?.appendSystemPrompt).toContain('주장별 현황(서버가 셌다)');

  clock += DAY;
  r.s.harness.loop.tick();
  expect((await reach(loop, (v) => v.usedToday === 2 && v.hold !== null, '다음 날')).recent[0]?.no).toBe(4);

  // 한도를 넘겨 한 번만 더
  await post('loop/once');
  expect((await reach(loop, (v) => v.usedToday === 3 && v.hold !== null, '한 번 더')).recent[0]?.no).toBe(5);
});

test('통합 화면이 막는 동안에는 새 바퀴를 시작하지 않고 이유를 보이며, 풀리면 이어 간다', async () => {
  let hold: PaceHold | null = { kind: 'usage', text: '오늘 치를 썼습니다.' };
  const { r, loop, post, patch } = await setup({ hold: () => hold, watch: () => () => {} });
  r.respond(roles({ manager: [assignTo('writer', ['H2'])], worker: [note], verifier: [report('pass')] }));
  await patch({ dailyRounds: 1 });
  await post('loop/start');
  await r.s.harness.loop.idle();
  expect(await loop()).toMatchObject({
    mode: 'ON',
    usedToday: 0,
    current: null,
    hold: { kind: 'shell-usage', text: '오늘 치를 썼습니다.' },
  });
  hold = null;
  r.s.harness.loop.tick();
  expect((await reach(loop, (v) => v.hold?.kind === 'limit', '한 바퀴')).usedToday).toBe(1);
});

test('같은 주장에서 진전 없이 세 바퀴면 멈추고 묻는다. 답하기 전과 멈춘 뒤에는 그 주장에 맡기지 못한다', async () => {
  const { r, id, loop, post, patch, approvals } = await setup();
  const prompts: string[] = [];
  const refused: string[] = [];
  const pick: Turn = async (q, tools) => {
    prompts.push(q.appendSystemPrompt ?? '');
    await assignTo('researcher', ['H2'], refused)(q, tools);
  };
  r.respond(roles({ manager: Array(9).fill(pick), worker: Array(9).fill(note), verifier: Array(9).fill(report('pass')) }));
  await patch({ dailyRounds: 20 });
  await post('loop/start');
  const stopped = await reach(loop, (v) => v.hold?.kind === 'idle', '멈춤');
  expect(stopped.recent.map((x) => x.outcome)).toEqual(['none', 'none', 'none']);
  expect(prompts[1]).not.toContain('바퀴째 진전 없음');
  expect(prompts[2]).toContain('2바퀴째 진전 없음');
  expect(refused[3]).toContain('연구자의 결정을 기다립니다');

  const [ask] = await approvals();
  expect(ask).toMatchObject({ kind: 'stuck', claims: ['H2'], state: 'PENDING' });
  expect(ask?.proposal.split('\n')).toHaveLength(4);
  const url = `approvals/${ask?.id}`;
  expect((await r.call('POST', `/api/projects/${id}/harness/${url}`, { approved: true })).status).toBe(400);
  await post(url, { approved: true, choice: 2 });
  const held = await reach(loop, (v) => v.hold?.kind === 'idle' && refused.length === 5, '사람이 멈춘 뒤');
  expect(held.heldClaims).toEqual(['H2']);
  expect(refused[4]).toContain('연구자가 멈춘 주장');

  await post('loop/claims/H2/release');
  const again = await reach(loop, (v) => v.recent.length > 3, '다시 시작');
  expect(again.heldClaims).toEqual([]);
});

test('검증된 근거가 늘면 진전이다. 반박도 진전으로 센다', async () => {
  const { r, loop, post, patch } = await setup();
  const refute: Turn = async (q, tools) => {
    const path = join(q.cwd, 'governance/evidence.md');
    const entry = '\n## E90 효과 없음\n- 종류: 문헌\n- 주장: H2\n- 방향: 반박\n- 근거: docs/notes.md\n- 검증: 미검증\n';
    writeFileSync(path, readFileSync(path, 'utf8') + entry);
    await submit(q, tools);
  };
  r.respond(roles({ manager: [assignTo('researcher', ['H2'])], worker: [refute], verifier: [report('pass')] }));
  await patch({ dailyRounds: 1 });
  await post('loop/start');
  const v = await reach(loop, (x) => x.hold !== null, '한 바퀴');
  expect(v.recent[0]?.outcome).toBe('progress');
});

test('일시정지하면 새 작업을 시작하지 않고, 재개하면 그 작업부터 이어 간다', async () => {
  const { r, id, loop, post, patch } = await setup();
  await patch({ dailyRounds: 1 });
  r.respond(
    roles({
      manager: [
        async (q, tools) => {
          await assignTo('writer', ['H2'])(q, tools);
          await post('loop/pause', { stopRuns: false });
        },
      ],
      worker: [note],
      verifier: [report('pass')],
    }),
  );
  await post('loop/start');
  await r.idle();
  expect((await tasksOf(r, id))[0]?.state).toBe('QUEUED');
  expect(await loop()).toMatchObject({ mode: 'PAUSED', hold: null, current: { state: 'WORKING' } });
  await post('loop/start');
  await reach(loop, (v) => v.hold !== null, '재개');
  expect((await tasksOf(r, id))[0]?.state).toBe('MERGED');
});

test('할 일이 없으면 쉬고, 새 소식이 있으면 다시 고른다', async () => {
  const { r, id, loop, post } = await setup();
  r.respond(roles({ manager: [() => {}, () => {}] }));
  await post('loop/start');
  expect((await reach(loop, (v) => v.hold !== null, '쉼')).hold?.kind).toBe('idle');
  const turns = () => r.s.jobs.store.list({ scope: String(id), kinds: ['H_MANAGER'] }).length;
  r.s.harness.loop.tick();
  await r.idle();
  expect(turns()).toBe(1);
  r.s.harness.notifyManager(id, '실험 서버가 연결됐습니다');
  await r.idle();
  expect(turns()).toBe(2);
  expect((await loop()).usedToday).toBe(0);
});

test('사용량 한도로 끊긴 작업은 실패로 적지 않고, 풀리면 그 세션을 이어서 끝낸다', async () => {
  const { r, id, loop, post, patch } = await setup();
  await patch({ dailyRounds: 1 });
  const resumed: ClaudeRunRequest[] = [];
  const cut: Turn = () => {
    throw new UsageLimitError('한도', new Date(Date.now() + 300), 3);
  };
  const go: Turn = async (q, tools) => {
    resumed.push(q);
    await note(q, tools);
  };
  r.respond(roles({ manager: [assignTo('writer', ['H2'])], worker: [cut, go], verifier: [report('pass')] }));
  await post('loop/start');
  await reach(loop, (v) => v.hold?.kind === 'limit', '한도가 풀린 뒤');
  expect((await tasksOf(r, id)).map((t) => t.state)).toEqual(['MERGED']);
  expect(resumed[0]?.prompt).toContain('앞 차례가 끝나기 전에 끊겼다');
});

test('서버를 껐다 켜면 끊긴 작업을 그 자리에서 이어 간다. 되풀이해 끊기면 실패로 닫는다', async () => {
  const { r, id, loop, post, patch } = await setup();
  await patch({ dailyRounds: 1 });
  const started = Promise.withResolvers<void>();
  const hang: Turn = (q) =>
    new Promise((_, reject) => {
      started.resolve();
      q.signal?.addEventListener('abort', () => reject(new Error('끊김')));
    });
  r.respond(roles({ manager: [assignTo('writer', ['H2'])], worker: [hang, note], verifier: [report('pass')] }));
  await post('loop/start');
  await started.promise;
  // 끄는 중에 끊긴 작업은 취소로 적지 않는다
  r.s.harness.close();
  const [job] = r.s.jobs.store.list({ kinds: ['H_WORK'] });
  r.s.jobs.abort(job?.id ?? 0);
  await r.idle();
  expect((await tasksOf(r, id))[0]?.state).toBe('WORKING');

  r.s.harness.recover();
  await reach(loop, (v) => v.hold !== null, '이어 가기');
  expect((await tasksOf(r, id))[0]?.state).toBe('MERGED');

  const s = r.s.harnessStore;
  const task = s.createTask({ projectId: id, role: 'writer', title: 't', goal: 'g', claims: ['H2'], acceptance: 'a', approvalId: null });
  s.updateTask(task.id, { state: 'WORKING', restarts: 3 });
  r.s.harness.recover();
  await r.idle();
  expect(s.task(task.id).state).toBe('FAILED');
});

test('한도와 시간대는 맞는 값만 받는다. 기준 문서가 없으면 시작하지 못한다', async () => {
  const { r, id, patch } = await setup();
  const url = `/api/projects/${id}/harness/loop`;
  for (const bad of [{ dailyRounds: 0 }, { dailyRounds: 1.5 }, { hours: { from: 9, to: 24 } }, { hours: {} }]) {
    expect((await r.call('PATCH', url, bad)).status).toBe(400);
  }
  expect(await patch({ hours: { from: 22, to: 7 }, measureHours: null })).toMatchObject({ hours: { from: 22, to: 7 }, measureHours: null });
});

test('진전 계산: 사람을 기다린 바퀴는 세지 않고, 사람이 계속하라고 한 뒤부터 다시 센다', () => {
  const none = { H1: 'none' } as const;
  const at = (n: number) => new Date(n);
  const rounds = [
    { results: none, endedAt: at(40) },
    { results: { H1: 'skip' } as const, endedAt: at(30) },
    { results: none, endedAt: at(20) },
    { results: { H1: 'progress' } as const, endedAt: at(10) },
    { results: none, endedAt: at(5) },
  ];
  expect(stalled(rounds, 'H1', 0)).toBe(2);
  expect(stalled(rounds, 'H1', 20)).toBe(1);
  expect(stalled(rounds, 'H2', 0)).toBe(0);

  const mark = { verified: 1, criteria: 1, standing: 'OPEN' };
  const failed = [{ role: 'experiment', state: 'FAILED', claims: ['H1'] }] as const;
  expect(claimResults({ H1: mark }, { H1: mark }, failed)).toEqual({ H1: 'none' });
  expect(claimResults({ H1: mark }, { H1: { ...mark, criteria: 2 } }, failed)).toEqual({ H1: 'progress' });
  expect(roundOutcome({})).toBe('skip');
});
