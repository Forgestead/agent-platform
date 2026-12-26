import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, setDefaultTimeout, test } from 'bun:test';

import type {
  ApprovalView,
  AuditView,
  CheckNote,
  ClaimStatus,
  LoopView,
  ManagerMessageView,
  RecapView,
  TaskView,
} from '../src/api/harness.ts';
import type { ProjectView } from '../src/api/views.ts';
import { resultAsks } from '../src/harness/results.ts';
import { editNotes, report, roles, setup as open, submit, tasksOf, type Turn, until } from './support/harness.ts';
import type { HttpRig } from './support/http.ts';

setDefaultTimeout(30_000);

let rig: HttpRig | null = null;
let clock = 0;
afterEach(async () => {
  await rig?.close();
  rig = null;
});

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

async function setup() {
  clock = Date.now();
  const made = await open({ now: () => clock });
  rig = made.r;
  const base = `/api/projects/${made.id}`;
  const h = `${base}/harness`;
  return {
    ...made,
    base,
    post: <T>(path: string, body: unknown = {}, status?: number) => made.r.json<T>('POST', `${base}/${path}`, body, status),
    loop: () => made.r.json<LoopView>('GET', `${h}/loop`),
    approvals: () => made.r.json<ApprovalView[]>('GET', `${h}/approvals`),
    audits: () => made.r.json<AuditView[]>('GET', `${h}/audits`),
    messages: () => made.r.json<ManagerMessageView[]>('GET', `${h}/messages`),
    /** 맡긴 일이 모두 병합되고 알림까지 남을 때까지(병합은 작업 줄 밖에서 돈다). */
    quiet: async () => {
      await until(
        async () => {
          const said = await made.r.json<ManagerMessageView[]>('GET', `${h}/messages`);
          return said.filter((m) => m.text.includes('병합됐습니다')).length - (await tasksOf(made.r, made.id)).length;
        },
        (n) => n === 0,
        '병합 알림',
      );
      await made.r.idle();
    },
    visit: async () => (await made.r.json<{ recap: RecapView | null }>('POST', `${h}/visit`, {}, 200)).recap,
  };
}

const assign: Turn = async (_q, tools) => {
  await tools.call('mcp__harness__assign_task', {
    role: 'researcher',
    title: 'Work H2',
    goal: '한다',
    claims: ['H2'],
    acceptance: '된다',
    reason: 'H2의 근거가 비어 있다',
    next: ['판정 기준 정하기'],
  });
};
const evidence =
  (direction: string): Turn =>
  async (q, tools) => {
    const path = join(q.cwd, 'governance/evidence.md');
    const entry = `\n## E90 결과\n- 종류: 문헌\n- 주장: H2\n- 방향: ${direction}\n- 근거: docs/notes.md\n- 검증: 미검증\n`;
    writeFileSync(path, readFileSync(path, 'utf8') + entry);
    await submit(q, tools);
  };
const gate =
  (prompts: string[] = []): Turn =>
  async (q, tools) => {
    prompts.push(q.prompt);
    await tools.call('mcp__harness__file_gate', {
      plain: '쉬운 말',
      why: '지금 정해야 한다',
      weakest: '근거가 하나뿐이다',
      questions: ['왜 하나인가'],
      figure: '../밖.png',
      sources: [
        { label: '노트', path: 'docs/notes.md' },
        { label: '없는 파일', path: 'docs/none.md' },
      ],
    });
  };
const audit =
  (concerns: unknown[]): Turn =>
  async (_q, tools) => {
    await tools.call('mcp__harness__file_audit', { summary: '핵심 주장으로 가고 있습니다', concerns });
  };

test('닫으면 도는 일을 멈추고 읽기만 되며, 다시 열면 그 자리에서 잇는다', async () => {
  const { r, id, base, post, loop, quiet } = await setup();
  let started = 0;
  const hang: Turn = (q) => {
    started++;
    return new Promise((_ok, fail) => q.signal?.addEventListener('abort', () => fail(new Error('중단'))));
  };
  r.respond(roles({ manager: [assign], worker: [hang, editNotes('이어서')], verifier: [report('pass')] }));
  await post('harness/loop/start');
  await until(
    async () => started,
    (n) => n === 1,
    '작업 시작',
  );
  const closed = await post<ProjectView>('close', { as: 'DROPPED', note: '다른 주제로' }, 200);
  expect(closed.closed).toMatchObject({ as: 'DROPPED', note: '다른 주제로' });
  await r.idle();
  // 끊긴 작업은 취소로 적지 않는다
  expect((await tasksOf(r, id))[0]?.state).toBe('WORKING');
  expect((await loop()).mode).toBe('PAUSED');

  // 읽기는 되고 바꾸기는 막힌다
  const writes: [string, string, unknown?][] = [
    ['POST', `${base}/chat`, { message: '안녕', mode: 'WEB' }],
    ['POST', `${base}/harness/loop/start`, {}],
    ['POST', `${base}/todos`, { text: '할 일' }],
    ['PATCH', base, { name: '새 이름' }],
    ['POST', `${base}/close`, { as: 'DROPPED' }],
  ];
  for (const [method, path, body] of writes) {
    expect((await r.call(method, path, body)).status, `${method} ${path}`).toBe(409);
  }
  expect((await r.call('GET', `${base}/overview`)).status).toBe(200);
  expect(() => r.s.jobs.status(id)).toThrow('닫은 연구');
  const status = await r.json<{ turns: unknown[]; jobs: unknown[] }>('GET', '/api/shell/status');
  expect(status.turns).toEqual([]);

  const reopened = await post<ProjectView>('reopen', {}, 200);
  expect(reopened.closed).toBeNull();
  // 자동 진행은 사람이 재개해야 이어 가고, 하던 작업은 바로 잇는다
  expect((await loop()).mode).toBe('PAUSED');
  const tasks = await until(
    () => tasksOf(r, id),
    (t: TaskView[]) => t[0]?.state === 'MERGED',
    '이어서 끝남',
  );
  expect(tasks).toHaveLength(1);
  expect((await r.call('POST', `${base}/reopen`, {})).status).toBe(409);
  await quiet();
});

test('주소에 연구 번호가 없는 기록도 닫은 연구면 고치지 못하고, 등록 해제는 된다', async () => {
  const { r, base, post } = await setup();
  const todo = await post<{ id: number }>('todos', { text: '할 일' });
  await post('close', { as: 'SUBMITTED', note: '' }, 200);
  expect((await r.call('PATCH', `/api/todos/${todo.id}`, { done: true })).status).toBe(409);
  expect((await r.call('DELETE', `/api/todos/${todo.id}`)).status).toBe(409);
  expect((await r.call('POST', `${base}/close`, { as: '없음' })).status).toBe(409);
  expect((await r.call('DELETE', base)).status).toBe(200);
});

test('반박이 검증되면 결과를 묻고, 확인 자료는 점검 에이전트가 쓴다', async () => {
  const { r, id, post, approvals, visit, quiet } = await setup();
  const prompts: string[] = [];
  r.respond(roles({ manager: [assign], worker: [evidence('반박')], verifier: [report('pass')], auditor: [gate(prompts)] }));
  expect(await visit()).toBeNull();
  clock += 1000;
  await r.json('PATCH', `/api/projects/${id}/harness/loop`, { dailyRounds: 1 }, 200);
  await post('harness/loop/start');
  const [ask] = await until(approvals, (a) => a[0]?.briefState === 'READY', '확인 자료');
  expect(ask).toMatchObject({ kind: 'result', claims: ['H2'], state: 'PENDING', title: expect.stringContaining('반대되는 결과') });
  expect(ask?.options).toHaveLength(3);
  // 연구 폴더에 없는 그림과 파일은 뺀다
  expect(ask?.brief).toMatchObject({ plain: '쉬운 말', figure: null, sources: [{ label: '노트', path: 'docs/notes.md' }] });
  expect(prompts[0]).toContain('독립 검증 의견');
  const checks = await r.json<CheckNote[]>('GET', `/api/projects/${id}/harness/approvals/${ask?.id}/checks`);
  expect(checks[0]).toMatchObject({ verdict: 'pass', summary: '문제 없음' });
  await quiet();

  // 같은 방문 동안은 처음 기준과 견준다
  clock += HOUR;
  const seen = await visit();
  expect(seen?.claims).toEqual([{ id: 'H2', title: '하위 주장', from: 'OPEN', to: 'REFUTED', verifiedBefore: 0, verifiedNow: 1 }]);
  expect(seen?.tasks).toHaveLength(1);
  expect((await visit())?.claims).toHaveLength(1);
  // 다섯 시간 뒤에 오면 마지막으로 본 때부터라 바뀐 것이 없다
  clock += 5 * HOUR;
  expect(await visit()).toBeNull();
});

test('「확인했습니다」 뒤에는 지금부터 다시 센다', async () => {
  const { r, post, visit } = await setup();
  await visit();
  await post('findings', { text: '새 발견' });
  clock += HOUR;
  expect((await visit())?.findings).toEqual(['새 발견']);
  await post('harness/visit/done', {}, 200);
  expect(await visit()).toBeNull();
  await r.idle();
});

test('두 주가 지나면 점검하고, 조정할 점이 있으면 묻는다. 답은 진행 에이전트에게 간다', async () => {
  const { r, id, post, approvals, audits, messages, quiet } = await setup();
  const concern = { claim: 'H2', observed: '같은 자리를 맴돕니다', suggestion: '기준부터 정합니다' };
  r.respond(
    roles({
      manager: [assign, assign, assign],
      worker: [editNotes('하나'), editNotes('둘')],
      verifier: [report('pass'), report('pass')],
      auditor: [audit([concern]), audit([])],
    }),
  );
  await r.json('PATCH', `/api/projects/${id}/harness/loop`, { dailyRounds: 1 }, 200);
  await post('harness/loop/start');
  await until(
    async () => r.json<LoopView>('GET', `/api/projects/${id}/harness/loop`),
    (v) => v.hold !== null,
    '한 바퀴',
  );
  await r.s.harness.audits.tick();
  expect(await audits()).toEqual([]);
  clock += 14 * DAY + HOUR;
  await r.s.harness.audits.tick();
  await r.s.harness.audits.tick();
  const [done] = await until(audits, (a) => a[0]?.state === 'DONE', '점검');
  expect(await audits()).toHaveLength(1);
  expect(done?.facts).toMatchObject({ rounds: 1, progressed: 0, days: 14, claims: [{ id: 'H2', tasks: 1, share: 100, stalled: 1 }] });
  const ask = (await approvals()).find((a) => a.kind === 'audit');
  expect(ask?.proposal).toContain('기준부터 정합니다');
  await post(`harness/approvals/${ask?.id}`, { approved: true, choice: 0 }, 200);
  expect((await messages()).at(-1)?.text).toContain('기준부터 정합니다');

  // 사람이 바로 시킨 점검은 조정할 것이 없으면 묻지 않는다
  await post('harness/audits', {}, 202);
  await until(audits, (a) => a.length === 2 && a[0]?.state === 'DONE', '둘째 점검');
  await quiet();
  expect((await approvals()).filter((a) => a.kind === 'audit')).toHaveLength(1);
  await quiet();
});

test('점검이 의견 없이 끝나면 실패로 남고 다시 할 수 있다', async () => {
  const { r, post, audits } = await setup();
  r.respond(roles({ auditor: [() => {}, audit([])] }));
  await post('harness/audits', {}, 202);
  await until(audits, (a) => a[0]?.state === 'FAILED', '실패');
  await post('harness/audits', {}, 202);
  await until(audits, (a) => a[0]?.state === 'DONE', '다시');
  await r.idle();
});

test('결과를 묻는 때: 처지가 바뀐 바퀴에서만, 반박이 먼저, 모두 지지면 확정', () => {
  const claim = (id: string, standing: ClaimStatus['standing'], s: number, f: number): ClaimStatus => ({
    id,
    title: id,
    standing,
    support: { total: s, verified: s },
    refute: { total: f, verified: f },
    open: 0,
    documentOnly: 0,
    criteria: [],
    trials: 0,
    judged: 0,
  });
  const was = (standing: string) => ({ verified: 0, criteria: 0, standing });
  const supported = [claim('H1', 'SUPPORTED', 1, 0), claim('H2', 'SUPPORTED', 1, 0)];
  expect(resultAsks({ H1: was('OPEN') }, supported)[0]?.claims).toEqual(['CC']);
  expect(resultAsks({ H1: was('SUPPORTED') }, supported)).toEqual([]);
  expect(resultAsks({ H1: was('OPEN') }, [claim('H1', 'SUPPORTED', 1, 0), claim('H2', 'OPEN', 0, 0)])).toEqual([]);
  expect(resultAsks({ H1: was('SUPPORTED') }, [claim('H1', 'MIXED', 1, 1)])[0]?.title).toContain('엇갈립니다');
  // 검증되지 않은 반박으로는 묻지 않는다
  expect(resultAsks({ H1: was('OPEN') }, [{ ...claim('H1', 'REFUTED', 0, 1), refute: { total: 1, verified: 0 } }])).toEqual([]);
});
