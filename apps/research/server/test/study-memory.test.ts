import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, setDefaultTimeout, test } from 'bun:test';

import type { ApprovalView, Comparison, ManagerMessageView } from '../src/api/harness.ts';
import type { AttemptsView, BackupView, DecisionView, JournalView, ResearchMap } from '../src/api/study.ts';
import { keepNames } from '../src/db/backup.ts';
import { fixture } from './support/fixture.ts';
import { editNotes, report, roles, setup as open, tasksOf, type Turn, until } from './support/harness.ts';
import type { HttpRig } from './support/http.ts';
import { callTool, services } from './support/services.ts';

setDefaultTimeout(30_000);

let rig: HttpRig | null = null;
afterEach(async () => {
  await rig?.close();
  rig = null;
});

async function setup(options: Parameters<typeof open>[0] = {}) {
  const made = await open(options);
  rig = made.r;
  const h = `/api/projects/${made.id}/harness`;
  let done = 0;
  return {
    ...made,
    h,
    get: <T>(path: string) => made.r.json<T>('GET', `${h}/${path}`, undefined, 200),
    decisions: () => made.r.json<DecisionView[]>('GET', `${h}/decisions`),
    say: (text = '해 줘') => made.r.json('POST', `${h}/messages`, { text }, 201),
    /** 다음 작업이 병합되고 뒷정리까지 끝날 때까지. */
    merged: async () => {
      done++;
      await until(
        () => made.r.json<ManagerMessageView[]>('GET', `${h}/messages`),
        (m) => m.filter((x) => x.text.includes('병합됐습니다')).length === done,
        '병합 알림',
      );
      await made.r.idle();
    },
  };
}

const assignTo =
  (role: string, claims = ['H2']): Turn =>
  async (_q, tools) => {
    await tools.call('mcp__harness__assign_task', {
      role,
      title: 'Work H2',
      goal: '한다',
      claims,
      acceptance: '된다',
      reason: '비어 있다',
      next: [],
    });
  };
/** 병합 알림에 답만 하는 차례. */
const rest: Turn = () => {};
const work = (extra: Record<string, unknown> = {}) => ({
  summary: '했습니다',
  claims: ['H2'],
  evidence: [],
  files: [],
  notes: '',
  followups: [],
  awaitRuns: [],
  responses: [],
  ...extra,
});

test('결정: 에이전트가 남기고 뒤집지만, 연구자가 정한 것은 다시 물어야 바뀐다', async () => {
  const { r, h, decisions, say } = await setup();
  const said: string[] = [];
  const contexts: string[] = [];
  const decide =
    (title: string, replaces?: number): Turn =>
    async (_q, tools) => {
      const out = await tools.call('mcp__harness__record_decision', {
        title,
        outcome: `${title} 고름`,
        reason: '까닭',
        alternatives: [{ text: '다른 길', why: '느리다' }],
        claims: ['H2'],
        ...(replaces === undefined ? {} : { replaces }),
      });
      said.push(JSON.stringify(out));
    };
  const ask =
    (replaces?: number): Turn =>
    async (_q, tools) => {
      await tools.call('mcp__harness__request_approval', {
        kind: 'decision',
        title: '비교군',
        reason: '둘 가운데 고른다',
        proposal: '고정 임계값',
        claims: ['H2'],
        options: [
          { label: '고정', effect: '단순하다' },
          { label: '적응', effect: '비싸다' },
        ],
        ...(replaces === undefined ? {} : { replaces }),
      });
    };
  const look: Turn = (q) => {
    contexts.push(`${q.prompt}\n${q.appendSystemPrompt ?? ''}`);
  };
  r.respond(roles({ manager: [decide('부하'), decide('부하 다시', 1), ask(), decide('뒤집기', 3), ask(3), look] }));
  await say();
  await r.idle();
  await say();
  await r.idle();
  let list = await decisions();
  expect(list.map((d) => [d.id, d.title, d.source, d.replacedBy])).toEqual([
    [2, '부하 다시', 'manager', null],
    [1, '부하', 'manager', 2],
  ]);

  await say();
  await r.idle();
  const [first] = await r.json<ApprovalView[]>('GET', `${h}/approvals`);
  await r.json('POST', `${h}/approvals/${first?.id}`, { approved: true, choice: 0, comment: '먼저 이것' }, 200);
  await r.idle();
  list = await decisions();
  expect(list[0]).toMatchObject({
    id: 3,
    title: '비교군',
    outcome: '고정',
    source: 'approval',
    alternatives: [{ text: '적응', why: '비싸다' }],
    claims: ['H2'],
  });
  expect(list[0]?.reason).toContain('먼저 이것');
  // 승인 카드로 정한 것은 에이전트가 스스로 뒤집지 못한다
  expect(said.at(-1)).toContain('연구자가 정한 것');
  expect(await decisions()).toHaveLength(3);

  // 다시 물어 승인받으면 앞의 결정이 뒤집힌다
  const second = await until(
    async () => {
      const waiting = (await r.json<ApprovalView[]>('GET', `${h}/approvals`)).find((a) => a.state === 'PENDING');
      if (waiting === undefined) {
        await say();
        await r.idle();
      }
      return waiting;
    },
    (a) => a !== undefined,
    '둘째 승인',
  );
  await r.json('POST', `${h}/approvals/${second?.id}`, { approved: true, choice: 1 }, 200);
  await r.idle();
  list = await decisions();
  expect(list.map((d) => [d.id, d.outcome, d.replacedBy])).toEqual([
    [4, '적응', null],
    [3, '고정', 4],
    [2, '부하 다시 고름', null],
    [1, '부하 고름', 2],
  ]);
  if (contexts.length === 0) {
    await say();
    await r.idle();
  }
  expect(contexts[0]).toContain('결정 4(연구자가 정함) 비교군: 적응');
  expect(contexts[0]).not.toContain('결정 3(');
});

test('대화에서도 같은 규칙으로 남기고 찾으며, 기록이 없던 때의 승인은 한 번만 옮긴다', async () => {
  const f = fixture();
  try {
    const p = f.project();
    const s = services(f);
    const a = s.harnessStore.addApproval({
      projectId: p.id,
      taskId: null,
      kind: 'decision',
      title: '앞의 승인',
      reason: '까닭',
      proposal: '이렇게',
      claims: ['H2'],
    });
    s.harnessStore.decideApproval(a.id, false, '아직');
    expect(s.decisions.backfill()).toBe(1);
    expect(s.decisions.backfill()).toBe(0);
    const chat = (input: Record<string, unknown>) =>
      callTool(s, { projectId: p.id }, 'record_decision', {
        title: '표기',
        outcome: 'ms',
        reason: '표와 같다',
        alternatives: [],
        claims: [],
        ...input,
      });
    expect((await chat({ replaces: 1 })).text).toContain('연구자가 정한 것');
    expect((await chat({ replaces: 9 })).isError).toBe(true);
    expect((await chat({})).isError).toBe(false);
    expect((await chat({ outcome: 's', replaces: 2 })).isError).toBe(false);
    expect(s.decisions.list(p.id).map((d) => [d.id, d.title, d.outcome, d.source, d.replacedBy])).toEqual([
      [3, '표기', 's', 'chat', null],
      [2, '표기', 'ms', 'chat', 3],
      [1, '앞의 승인', '거절', 'approval', null],
    ]);
    const found = await callTool(s, { projectId: p.id }, 'find_records', { type: 'decision', query: '표기' });
    expect(found.text).toContain('맞는 기록 2개');
    expect(found.text).toContain('결정 3로 바뀌어 지금은 유효하지 않다');
  } finally {
    f.cleanup();
  }
});

const RAW = {
  profiles: [
    {
      id: 'mini',
      command: [
        'python3',
        '-c',
        'import os, sys; d = sys.argv[1]; os.makedirs(d, exist_ok=True); open(os.path.join(d, "trace.jsonl"), "w").write(\'{"t": 0, "node": "api", "p95": 10}\\n\'); open(os.path.join(d, "note.md"), "w").write("ok")',
        '{runDir}',
      ],
      params: {},
      series: { files: '{runDir}/trace.jsonl', time: 't', group: 'node', metrics: ['p95'] },
    },
  ],
};
const VALUE = { name: 'p95', value: '10', how: 'trace.jsonl 을 읽었다' };
const same: Comparison = { name: 'p95', mine: '10', theirs: '10', match: true, note: '' };
const blind: Turn = async (_q, tools) => {
  await tools.call('mcp__harness__record_blind', { values: [VALUE], judgement: '기준 없음', blocked: '' });
};

test('git 이 무시하는 원시 결과는 병합 뒤에도 남고, 같은 주장의 다음 작업이 자료와 함께 받는다', async () => {
  const { r, id, dir, h, get, say, merged, decisions } = await setup({
    files: { 'governance/experiments.json': JSON.stringify(RAW), '.gitignore': 'trace.jsonl\n' },
  });
  let runId = 0;
  let tree = '';
  const run: Turn = async (q, tools) => {
    tree = q.cwd;
    const out = JSON.stringify(await tools.call('mcp__harness__start_run', { profile: 'mini', purpose: 'explore', params: {} }));
    runId = Number(/실행 (\d+)/.exec(out)?.[1] ?? 0);
    await tools.call('mcp__harness__submit_work', work({ awaitRuns: [runId] }));
  };
  const write: Turn = async (q, tools) => {
    writeFileSync(join(q.cwd, 'docs/notes.md'), '# 노트\n결과\n');
    await tools.call(
      'mcp__harness__submit_work',
      work({ decisions: [{ title: '표본 간격', outcome: '1초', reason: '변동을 본다', alternatives: [{ text: '10초', why: '놓친다' }] }] }),
    );
  };
  let prompt = '';
  let brought: string[] = [];
  let other = '없음';
  const next: Turn = async (q, tools) => {
    prompt = q.prompt;
    const runs = join(q.cwd, 'results/agent-runs');
    brought = existsSync(runs) ? readdirSync(runs, { recursive: true }).map(String) : [];
    await editNotes('둘째')(q, tools);
  };
  const unrelated: Turn = async (q, tools) => {
    other = JSON.stringify(readdirSync(join(q.cwd, 'results/agent-runs'), { recursive: true }));
    await editNotes('셋째')(q, tools);
  };
  r.respond(
    roles({
      manager: [assignTo('experiment'), rest, assignTo('writer'), rest, assignTo('writer', ['SC1'])],
      worker: [run, write, next, unrelated],
      blind: [blind],
      verifier: [report('pass', [same]), report('pass'), report('pass')],
    }),
  );
  await say();
  await merged();
  const [first] = await tasksOf(r, id);
  expect(first?.state).toBe('MERGED');
  // 작업 트리는 치웠는데 그래프는 그대로 읽힌다
  expect(existsSync(tree)).toBe(false);
  expect(await get<unknown[]>(`runs/${runId}/series`)).toHaveLength(1);
  expect(existsSync(join(dir, 'results', 'agent-runs', 'trace.jsonl'))).toBe(false);
  expect((await decisions())[0]).toMatchObject({ title: '표본 간격', source: 'task', taskId: first?.id, claims: ['H2'] });

  await say();
  await merged();
  expect(brought.some((f) => f.endsWith('trace.jsonl'))).toBe(true);
  expect(prompt).toContain('<이 작업의 자료>');
  expect(prompt).toContain('표본 간격: 1초');
  expect(prompt).toContain(`실행 ${runId} mini(탐색: 판정에 쓰지 못한다)`);
  expect(prompt).not.toContain('(작업 폴더에 없다)');

  // 다른 주장을 다루는 작업에는 놓지 않는다
  await say();
  await merged();
  expect(other).not.toContain('trace.jsonl');

  const tried = await r.json<AttemptsView>('GET', `${h}/attempts`);
  expect(tried.items).toMatchObject([{ key: `r${runId}`, group: 'mini', judge: false, result: 'verified', claims: ['H2'] }]);
});

test('일지와 달 요약, 연구 지도는 기록에서 나온다', async () => {
  let clock = new Date(2026, 9, 5, 12).getTime();
  const { r, id, h, say, merged } = await setup({ now: () => clock });
  const entry = (n: number, direction: string) =>
    `\n## E9${n} 결과 ${n}\n- 종류: 문헌\n- 주장: H2\n- 방향: ${direction}\n- 근거: docs/notes.md\n- 검증: 미검증\n`;
  const evidence =
    (n: number, direction: string): Turn =>
    async (q, tools) => {
      const path = join(q.cwd, 'governance/evidence.md');
      writeFileSync(path, readFileSync(path, 'utf8') + entry(n, direction));
      await tools.call('mcp__harness__submit_work', work());
    };
  r.respond(
    roles({
      manager: [assignTo('researcher'), rest, assignTo('researcher')],
      worker: [evidence(1, '지지'), evidence(2, '반박')],
      verifier: [report('pass'), report('pass')],
    }),
  );
  const visit = () => r.json('POST', `${h}/visit`, {}, 200);
  await visit();
  clock = new Date(2026, 9, 6, 12).getTime();
  await say();
  await merged();
  await visit();
  clock = new Date(2026, 10, 3, 12).getTime();
  await say();
  await merged();
  await visit();

  const last = await r.json<JournalView>('GET', `${h}/journal`);
  expect(last.months).toEqual(['2026-11', '2026-10']);
  expect(last.summary).toMatchObject({
    month: '2026-11',
    tasks: { verified: 1, dropped: 0 },
    claims: [{ id: 'H2', from: 'SUPPORTED', to: 'MIXED' }],
  });
  expect(last.entries.map((e) => e.kind).sort()).toEqual(['claim', 'task']);
  const before = await r.json<JournalView>('GET', `${h}/journal?month=2026-10`);
  expect(before.summary.claims).toMatchObject([{ id: 'H2', from: 'OPEN', to: 'SUPPORTED', verifiedNow: 1 }]);
  expect((await r.call('GET', `${h}/journal?month=2026-13`)).status).toBeGreaterThanOrEqual(400);
  const file = await r.call('GET', `${h}/journal.md?month=2026-10`);
  expect(file.headers.get('content-disposition')).toContain('2026-10');
  const text = await file.text();
  expect(text).toStartWith('# 시험 연구: 2026년 10월 요약');
  expect(text).toContain('검증을 통과한 작업 1개');
  expect(text).toContain('H2 하위 주장');

  const map = await r.json<ResearchMap>('GET', `${h}/map`);
  expect(map.core).toBe('핵심 주장');
  const h2 = map.claims.find((c) => c.id === 'H2');
  expect(h2?.evidence.map((e) => [e.id, e.direction, e.verified])).toEqual([
    ['E91', '지지', true],
    ['E92', '반박', true],
  ]);
  expect(h2?.tasks).toHaveLength(2);
  expect(h2?.gaps).toEqual(['확정된 판정 기준이 없습니다', '연결된 선행연구가 없습니다']);
  expect(map.loose).toEqual([]);
  expect(id).toBeGreaterThan(0);
});

test('백업: 하루 하나, 오래된 것은 주와 달마다 남기고, 못 뜨면 까닭을 보인다', async () => {
  const { r } = await setup();
  const made = await r.json<BackupView>('POST', '/api/system/backup', {}, 200);
  expect(made.error).toBeNull();
  expect(made.files).toHaveLength(1);
  const again = await r.json<BackupView>('POST', '/api/system/backup', {}, 200);
  expect(again.files).toHaveLength(1);
  const { Database } = await import('bun:sqlite');
  const copy = new Database(join(made.folder, made.files[0]?.name ?? ''), { readonly: true });
  expect(copy.query('select count(*) as n from project').get()).toEqual({ n: 1 });
  copy.close();

  const names = Array.from({ length: 400 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    return `research-agent-${d}.db`;
  });
  const kept = [...keepNames([...names, '남의 파일.db'])].sort();
  expect(kept.slice(-7)).toEqual(names.slice(-7));
  expect(kept.length).toBeLessThanOrEqual(7 + 4 + 12);
  expect(new Set(kept.map((n) => n.slice(0, 22))).size).toBe(12);

  const { BackupService } = await import('../src/db/backup.ts');
  const { Database: Db } = await import('bun:sqlite');
  const file = join(made.folder, '파일');
  writeFileSync(file, 'x');
  const bad = new BackupService(new Db(':memory:'), join(file, '밑'));
  expect(bad.run().error).not.toBeNull();
});
