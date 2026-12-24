import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, expect, test } from 'bun:test';

import type { ApprovalView, Comparison, HarnessTaskDetail, ManagerMessageView, TaskView } from '../src/api/harness.ts';
import type { FindingView } from '../src/api/views.ts';
import { type HttpRig, httpRig } from './support/http.ts';
import { FakeHost, initStudy, remoteHead, StudyGit } from './support/study.ts';

let rig: HttpRig | null = null;
afterEach(async () => {
  await rig?.close();
  rig = null;
});

type Turn = (request: ClaudeRunRequest, tools: FakeTools) => Promise<void> | void;

/** 역할마다 차례로 쓸 대답. 역할은 요청의 하네스 도구로 가린다. */
function roles(turns: { manager?: Turn[]; worker?: Turn[]; blind?: Turn[]; verifier?: Turn[] }) {
  const used = { manager: 0, worker: 0, blind: 0, verifier: 0 };
  return async (request: ClaudeRunRequest, tools: FakeTools) => {
    const allowed = request.allowedTools ?? [];
    const role = allowed.includes('mcp__harness__assign_task')
      ? 'manager'
      : allowed.includes('mcp__harness__file_report')
        ? 'verifier'
        : allowed.includes('mcp__harness__record_blind')
          ? 'blind'
          : 'worker';
    const list = turns[role] ?? [];
    const turn = list[used[role]++];
    await turn?.(request, tools);
    return { text: `${role} 차례 ${used[role]}` };
  };
}

const assign: Turn = async (_r, tools) => {
  await tools.call('mcp__harness__assign_task', {
    role: 'writer',
    title: 'Notes update',
    goal: '노트에 H2 근거를 적는다',
    claims: ['H2'],
    acceptance: '노트에 한 줄이 늘었다',
  });
};
const submit: Turn = async (_r, tools) => {
  await tools.call('mcp__harness__submit_work', {
    summary: '노트를 고쳤습니다',
    claims: ['H2'],
    evidence: [],
    files: ['docs/notes.md'],
    notes: '',
    followups: ['다음에 볼 것'],
    awaitRuns: [],
    responses: [],
  });
};
const editNotes =
  (line: string): Turn =>
  async (request, tools) => {
    writeFileSync(join(request.cwd, 'docs/notes.md'), `# 노트\n${line}\n`);
    await submit(request, tools);
  };
const report =
  (verdict: 'pass' | 'fail', compared: Comparison[] = []): Turn =>
  async (_r, tools) => {
    await tools.call('mcp__harness__file_report', {
      verdict,
      summary: verdict === 'pass' ? '문제 없음' : '근거가 없습니다',
      issues:
        verdict === 'pass'
          ? []
          : [
              {
                id: 'V1',
                file: 'docs/notes.md',
                location: '2행',
                type: '근거 없음',
                observed: '근거 행렬 항목이 없다',
                rule: 'R6',
                reason: '실측 수치는 근거가 필요하다',
                owner: 'writer',
                request: '근거를 적는다',
              },
            ],
      rechecks: [],
      compared,
    });
  };

async function setup(options: { readonly hook?: string; readonly autoMerge?: boolean; readonly files?: Record<string, string> } = {}) {
  const host = new FakeHost();
  rig = httpRig({ harness: { git: new StudyGit(), gitHost: host, ciPollMs: 5, ciTimeoutMs: 2000 } });
  const dir = rig.folder();
  const origin = join(dir, '..', 'origin.git');
  await initStudy(dir, origin, {
    ...(options.hook === undefined ? {} : { hook: options.hook }),
    ...(options.files === undefined ? {} : { files: options.files }),
  });
  const res = await rig.call('POST', '/api/projects', { path: dir, name: '시험 연구', overview: false });
  const { project } = (await res.json()) as { project: { id: number } };
  await rig.idle();
  if (options.autoMerge === false) {
    await rig.json('PATCH', `/api/projects/${project.id}/harness`, { autoMerge: false }, 200);
  }
  return { r: rig, id: project.id, dir, origin, host };
}

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, what: string): Promise<T> {
  for (let i = 0; i < 400; i++) {
    const v = await read();
    if (ok(v)) {
      return v;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`기다림이 끝나지 않았습니다: ${what}`);
}

const tasksOf = (r: HttpRig, id: number) => r.json<TaskView[]>('GET', `/api/projects/${id}/harness/tasks`);

/** 병합까지 기다린다. 병합 뒤의 정리와 Manager 알림(뒤에서 돈다)까지 끝나야 다음 시험이 DB 를 닫을 수 있다. */
async function merged(r: HttpRig, id: number): Promise<TaskView | undefined> {
  await until(
    () => r.json<ManagerMessageView[]>('GET', `/api/projects/${id}/harness/messages`),
    (m) => m.some((x) => x.author === 'system' && x.text.includes('병합됐습니다')),
    '병합 알림',
  );
  await r.idle();
  return (await tasksOf(r, id))[0];
}

test('Manager가 맡긴 작업이 커밋, 검증 통과, PR, CI, 병합까지 간다', async () => {
  const { r, id, origin, host } = await setup();
  r.respond(roles({ manager: [assign], worker: [editNotes('H2 근거 한 줄')], verifier: [report('pass')] }));
  const sent = await r.json<{ message: ManagerMessageView }>(
    'POST',
    `/api/projects/${id}/harness/messages`,
    { text: 'H2를 보강해 줘' },
    201,
  );
  expect(sent.message.author).toBe('user');

  const task = await merged(r, id);
  expect(task?.state).toBe('MERGED');
  expect(task?.branch).toStartWith('agent/t1-writer-notes-update');
  expect(task?.prNumber).toBe(1);
  expect(host.prs[0]?.title).toBe('agent(writer): Notes update');
  expect(host.prs[0]?.body).toContain('검증 1회');
  expect(host.merged).toEqual([1]);
  // 브랜치는 원격에 올라갔고, 커밋에 바뀐 노트가 있다
  expect(await remoteHead(origin, task?.branch ?? '')).not.toBeNull();

  const detail = await r.json<HarnessTaskDetail>('GET', `/api/projects/${id}/harness/tasks/${task?.id}`, undefined, 200);
  expect(detail.reports.map((x) => x.verdict)).toEqual(['pass']);
  // 후속 후보가 남는다(R7)
  const followups = await r.json<{ title: string }[]>('GET', `/api/projects/${id}/harness/followups`);
  expect(followups.map((f) => f.title)).toEqual(['다음에 볼 것']);
  // 반영된 결과는 그 작업을 출처로 하는 발견이 된다
  const findings = await r.json<FindingView[]>('GET', `/api/projects/${id}/findings`);
  expect(findings.map((f) => [f.sourceKind, f.text, f.sourceLabel])).toEqual([['TASK', '노트를 고쳤습니다', 'Notes update']]);
  await r.idle();
  // 병합을 Manager 에게 알렸다
  const msgs = await r.json<ManagerMessageView[]>('GET', `/api/projects/${id}/harness/messages`);
  expect(msgs.some((m) => m.author === 'system' && m.text.includes('병합됐습니다'))).toBe(true);
});

test('검증이 수정 요청을 내면 작업자 세션을 이어 고치고, 다시 검증해 통과한다', async () => {
  const { r, id, host } = await setup();
  r.respond(
    roles({
      manager: [assign],
      worker: [editNotes('첫 시도'), editNotes('E3 근거를 붙인 두 번째')],
      verifier: [report('fail'), report('pass')],
    }),
  );
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '해 줘' }, 201);
  const task = await merged(r, id);
  expect(task?.iteration).toBe(1);
  const detail = await r.json<HarnessTaskDetail>('GET', `/api/projects/${id}/harness/tasks/${task?.id}`);
  expect(detail.reports.map((x) => x.verdict)).toEqual(['fail', 'pass']);
  expect(detail.reports[0]?.issues[0]?.rule).toBe('R6');
  // 수정 차례는 작업자 세션을 이어 쓴다
  const workerRuns = r.s.jobs.store.list({ scope: String(id), kinds: ['H_WORK'] });
  expect(workerRuns).toHaveLength(2);
  expect(host.merged).toEqual([1]);
});

test('검증을 네 번 넘지 못하면 사람 판단으로 넘기고 PR을 올리지 않는다', async () => {
  const { r, id, host } = await setup();
  r.respond(roles({ manager: [assign], worker: Array(4).fill(editNotes('또')), verifier: Array(4).fill(report('fail')) }));
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '해 줘' }, 201);
  const [task] = await until(
    () => tasksOf(r, id),
    (t) => t[0]?.state === 'ESCALATED',
    '사람 판단',
  );
  await r.idle();
  expect(task?.error).toContain('검증을 4번');
  expect(host.prs).toHaveLength(0);
});

test('보호 파일을 바꾸면 승인 카드를 띄우고, 승인한 뒤에 커밋하고 검증한다(R2)', async () => {
  const { r, id, host } = await setup();
  const touchCharter: Turn = async (request, tools) => {
    const path = join(request.cwd, 'governance/charter.md');
    writeFileSync(path, `${readFileSync(path, 'utf8')}\n## H9 새 주장\n- 위상: 하위\n`);
    await submit(request, tools);
  };
  r.respond(roles({ manager: [assign], worker: [touchCharter], verifier: [report('pass')] }));
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '해 줘' }, 201);
  await until(
    () => tasksOf(r, id),
    (t) => t[0]?.state === 'AWAITING_APPROVAL',
    '승인 대기',
  );
  const [approval] = await r.json<ApprovalView[]>('GET', `/api/projects/${id}/harness/approvals`);
  expect(approval?.kind).toBe('protected-change');
  expect(approval?.reason).toContain('governance/charter.md');
  expect(host.prs).toHaveLength(0);

  await r.json('POST', `/api/projects/${id}/harness/approvals/${approval?.id}`, { approved: true, comment: '좋아요' }, 200);
  expect((await merged(r, id))?.state).toBe('MERGED');
});

test('훅이 커밋을 막으면 훅 출력을 작업자에게 돌려 고치게 한다(R9, 건너뛰지 않는다)', async () => {
  // 노트에 「금지」가 있으면 막는 훅
  const hook = '#!/bin/sh\nif git diff --cached | grep -q 금지; then echo "규칙 위반: 금지 단어" >&2; exit 1; fi\n';
  const { r, id } = await setup({ hook });
  r.respond(roles({ manager: [assign], worker: [editNotes('금지 단어'), editNotes('고친 줄')], verifier: [report('pass')] }));
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '해 줘' }, 201);
  const task = await merged(r, id);
  expect(task?.iteration).toBe(1);
  const fix = r.s.jobs.store.list({ scope: String(id), kinds: ['H_WORK'] }).find((j) => (j.input as { mode?: string }).mode === 'hook');
  expect((fix?.input as { note?: string }).note).toContain('규칙 위반');
});

test('자동 병합을 끄면 PR만 올리고 병합하지 않는다', async () => {
  const { r, id, host } = await setup({ autoMerge: false });
  r.respond(roles({ manager: [assign], worker: [editNotes('줄')], verifier: [report('pass')] }));
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '해 줘' }, 201);
  await until(
    () => r.json<ManagerMessageView[]>('GET', `/api/projects/${id}/harness/messages`),
    (m) => m.some((x) => x.text.includes('자동 병합이 꺼져')),
    'PR 알림',
  );
  await r.idle();
  expect(host.prs).toHaveLength(1);
  expect(host.merged).toEqual([]);
  const [task] = await tasksOf(r, id);
  expect(task?.state).toBe('PUBLISHING');
});

const RUN_SCRIPT = [
  'import json, os, sys',
  'd = sys.argv[1]',
  'os.makedirs(d, exist_ok=True)',
  'for i in range(3):',
  '    open(os.path.join(d, "ledger.jsonl"), "a").write(json.dumps({"cell": "c%d" % i}) + "\\n")',
  '    open(os.path.join(d, "trace.jsonl"), "a").write(json.dumps({"t": i, "node": "api", "p95": 10 + i}) + "\\n")',
  'print("done")',
].join('\n');

const PROFILE = {
  profiles: [
    {
      id: 'mini',
      command: ['python3', '-c', RUN_SCRIPT, '{runDir}'],
      params: { cells: { flag: '--cells', default: '' } },
      progress: { ledger: '{runDir}/ledger.jsonl', key: 'cell' },
      series: { files: '{runDir}/trace.jsonl', time: 't', group: 'node', metrics: ['p95'] },
    },
  ],
};

test('실험 작업자가 프로필로 실험을 돌리고, 끝나기를 기다렸다가 이어서 내며, 그래프 시계열을 읽는다', async () => {
  const { r, id } = await setup({ files: { 'governance/experiments.json': JSON.stringify(PROFILE) } });
  let runId = 0;
  const startRun: Turn = async (_q, tools) => {
    const out = JSON.stringify(await tools.call('mcp__harness__start_run', { profile: 'mini', purpose: 'explore', params: {} }));
    runId = Number(/실행 (\d+)/.exec(out)?.[1] ?? 0);
    await tools.call('mcp__harness__submit_work', {
      summary: '실험을 돌렸습니다',
      claims: ['H2'],
      evidence: [],
      files: [],
      notes: '',
      followups: [],
      awaitRuns: [runId],
      responses: [],
    });
  };
  const assignExp: Turn = async (_q, tools) => {
    await tools.call('mcp__harness__assign_task', {
      role: 'experiment',
      title: 'Mini run',
      goal: '돌린다',
      claims: ['H2'],
      acceptance: '결과',
    });
  };
  let series: unknown = null;
  const afterRun: Turn = async (request, tools) => {
    // 작업 트리가 남아 있는 동안 그래프 시계열을 읽는다
    series = await r.json('GET', `/api/projects/${id}/harness/runs/${runId}/series`, undefined, 200);
    await editNotes('결과를 적었다')(request, tools);
  };
  r.respond(roles({ manager: [assignExp], worker: [startRun, afterRun], blind: [compute], verifier: [report('pass', [same])] }));
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '실험 돌려 줘' }, 201);
  const task = await merged(r, id);
  expect(task?.state).toBe('MERGED');
  const runs = await r.json<{ id: number; state: string; done: number; runDir: string }[]>('GET', `/api/projects/${id}/harness/runs`);
  expect(runs[0]?.state).toBe('DONE');
  expect(runs[0]?.done).toBe(3);
  expect(runs[0]?.runDir).toStartWith('results/agent-runs/');
  expect(series).toEqual([
    {
      group: 'api',
      metric: 'p95',
      points: [
        [0, 10],
        [1, 11],
        [2, 12],
      ],
    },
  ]);
  const log = await r.json<{ text: string }>('GET', `/api/projects/${id}/harness/runs/${runs[0]?.id}/log`, undefined, 200);
  expect(log.text).toContain('done');
});

test('Manager는 기준 문서에 없는 주장 ID로 작업을 맡기지 못한다(R1)', async () => {
  const { r, id } = await setup();
  let result = '';
  r.respond(
    roles({
      manager: [
        async (_q, tools) => {
          const out = await tools.call('mcp__harness__assign_task', {
            role: 'writer',
            title: 'x',
            goal: 'x',
            claims: ['H99'],
            acceptance: 'x',
          });
          result = JSON.stringify(out);
        },
      ],
    }),
  );
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '해 줘' }, 201);
  await r.idle();
  expect(result).toContain('기준 문서에 없습니다');
  expect(await tasksOf(r, id)).toEqual([]);
});

test('파일 보기: 연구 폴더 안만, 숨긴 폴더와 밖을 가리키는 링크는 거부한다', async () => {
  const { r, id, dir } = await setup();
  const files = await r.json<{ name: string }[]>('GET', `/api/projects/${id}/harness/files?dir=`, undefined, 200);
  expect(files.map((f) => f.name)).toContain('governance');
  expect(files.map((f) => f.name)).not.toContain('.git');
  const text = await r.json<{ text: string }>('GET', `/api/projects/${id}/harness/text?path=docs/notes.md`, undefined, 200);
  expect(text.text).toBe('# 노트\n');
  expect((await r.call('GET', `/api/projects/${id}/harness/text?path=../origin.git/HEAD`)).status).toBe(400);
  expect((await r.call('GET', `/api/projects/${id}/harness/files?dir=.git`)).status).toBe(400);
  const { symlinkSync } = await import('node:fs');
  symlinkSync(join(dir, '..', 'origin.git'), join(dir, 'outside'));
  expect(existsSync(join(dir, 'outside'))).toBe(true);
  expect((await r.call('GET', `/api/projects/${id}/harness/files?dir=outside`)).status).toBe(400);
});

test('작업자가 도는 동안에도 Manager는 답한다', async () => {
  const { r, id } = await setup();
  const release = Promise.withResolvers<void>();
  const working = Promise.withResolvers<void>();
  const slow: Turn = async (request, tools) => {
    working.resolve();
    await release.promise;
    await editNotes('H2 근거 한 줄')(request, tools);
  };
  r.respond(roles({ manager: [assign], worker: [slow], verifier: [report('pass')] }));
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: 'H2를 보강해 줘' }, 201);
  await working.promise;
  await r.json('POST', `/api/projects/${id}/harness/messages`, { text: '어디까지 됐어?' }, 201);
  const answers = await until(
    async () => (await r.json<ManagerMessageView[]>('GET', `/api/projects/${id}/harness/messages`)).filter((m) => m.author === 'manager'),
    (m) => m.length === 2,
    'Manager 의 둘째 답',
  );
  expect(answers.at(-1)?.text).toBe('manager 차례 2');
  expect((await tasksOf(r, id))[0]?.state).toBe('WORKING');
  release.resolve();
  expect((await merged(r, id))?.state).toBe('MERGED');
});

// ── 결론을 가린 검증

const P95 = { name: '평균 p95', value: '11', how: 'trace.jsonl 세 줄의 평균' };
const same: Comparison = { name: P95.name, mine: '11', theirs: '11', match: true, note: '' };
const compute: Turn = async (_q, tools) => {
  await tools.call('mcp__harness__record_blind', { values: [P95], judgement: '기준이 없어 판정하지 않았다', blocked: '' });
};
const assignTo =
  (role: string, claims: string[]): Turn =>
  async (_q, tools) => {
    await tools.call('mcp__harness__assign_task', { role, title: 'Look at p95', goal: '본다', claims, acceptance: '결과' });
  };
const say = (r: HttpRig, id: number) => r.json('POST', `/api/projects/${id}/harness/messages`, { text: '해 줘' }, 201);
const RESULT = { 'governance/paths.json': JSON.stringify({ results: ['results/'], paper: [] }) };

/** 결과 파일을 만들고 문서에 결론을 적는 작업자. */
const measure: Turn = async (request, tools) => {
  mkdirSync(join(request.cwd, 'results'), { recursive: true });
  writeFileSync(join(request.cwd, 'results/raw.csv'), 'p95\n10\n11\n12\n');
  await editNotes('p95 평균은 99로 크게 나빠졌다')(request, tools);
};

test('검증은 제출을 보기 전에 원시 결과만 있는 폴더에서 먼저 계산한다(R4)', async () => {
  const { r, id } = await setup({ files: RESULT });
  const seen = { prompt: '', notes: '', raw: '', cwd: '' };
  const look: Turn = async (request, tools) => {
    seen.prompt = request.prompt;
    seen.cwd = request.cwd;
    seen.notes = readFileSync(join(request.cwd, 'docs/notes.md'), 'utf8');
    seen.raw = readFileSync(join(request.cwd, 'results/raw.csv'), 'utf8');
    await compute(request, tools);
  };
  let compare = '';
  const judge: Turn = async (request, tools) => {
    compare = request.prompt;
    await report('pass', [same])(request, tools);
  };
  r.respond(roles({ manager: [assignTo('experiment', ['H2'])], worker: [measure], blind: [look], verifier: [judge] }));
  await say(r, id);
  const task = await merged(r, id);
  expect(seen.raw).toContain('11');
  expect(seen.notes).toBe('# 노트\n');
  expect(seen.prompt).not.toContain('노트를 고쳤습니다');
  expect(seen.prompt).toContain('results/raw.csv');
  // 먼저 계산한 값은 비교 차례에 넘어가고 기록에 남는다. 폴더는 치운다
  expect(compare).toContain('평균 p95: 11');
  expect(existsSync(seen.cwd)).toBe(false);
  const detail = await r.json<HarnessTaskDetail>('GET', `/api/projects/${id}/harness/tasks/${task?.id}`);
  expect(detail.blinds.map((b) => b.values)).toEqual([[P95]]);
  expect(detail.reports[0]?.compared).toEqual([same]);
});

test('먼저 계산한 값과 제출이 다르면 통과로 내도 수정 요청이 되고, 결과가 그대로면 다시 계산하지 않는다', async () => {
  const { r, id } = await setup({ files: RESULT });
  let missed = '';
  const wrong: Turn = async (request, tools) => {
    // 비교를 빼먹은 보고서는 받지 않는다
    missed = JSON.stringify(
      await tools.call('mcp__harness__file_report', { verdict: 'pass', summary: '좋다', issues: [], rechecks: [], compared: [] }),
    );
    await report('pass', [{ ...same, theirs: '99', match: false }])(request, tools);
  };
  r.respond(
    roles({
      manager: [assignTo('experiment', ['H2'])],
      worker: [measure, editNotes('p95 평균은 11이다')],
      blind: [compute],
      verifier: [wrong, report('pass', [same])],
    }),
  );
  await say(r, id);
  const task = await merged(r, id);
  expect(missed).toContain('compared에 없는 값: 평균 p95');
  const detail = await r.json<HarnessTaskDetail>('GET', `/api/projects/${id}/harness/tasks/${task?.id}`);
  expect(detail.reports.map((x) => [x.verdict, x.issues[0]?.type])).toEqual([
    ['fail', '수치 불일치'],
    ['pass', undefined],
  ]);
  expect(detail.blinds).toHaveLength(1);
});

test('검증 에이전트가 계산을 남기지 않고 끝나면 통과시키지 않는다', async () => {
  const { r, id, host } = await setup({ files: RESULT });
  r.respond(roles({ manager: [assignTo('experiment', ['H2'])], worker: [measure], blind: [() => undefined] }));
  await say(r, id);
  const [task] = await until(
    () => tasksOf(r, id),
    (t) => t[0]?.state === 'FAILED',
    '검증 실패',
  );
  await r.idle();
  expect(task?.error).toContain('record_blind');
  expect(host.prs).toHaveLength(0);
});

test('파일을 바꾸지 않은 결론도 검증을 거친다', async () => {
  const { r, id, host } = await setup();
  r.respond(roles({ manager: [assign], worker: [submit], verifier: [report('pass')] }));
  await say(r, id);
  const [task] = await until(
    () => tasksOf(r, id),
    (t) => t[0]?.state === 'CONCLUDED',
    '결론 검증',
  );
  await r.idle();
  const detail = await r.json<HarnessTaskDetail>('GET', `/api/projects/${id}/harness/tasks/${task?.id}`);
  expect(detail.reports.map((x) => x.verdict)).toEqual(['pass']);
  expect(task?.stateLabel).toBe('검증 통과');
  expect(host.prs).toHaveLength(0);
});

test('확정된 판정 기준이 없으면 판정용 실험을 시작하지 못한다(R3)', async () => {
  const { r, id } = await setup({ files: { 'governance/experiments.json': JSON.stringify(PROFILE) } });
  let blocked = '';
  const tryJudge: Turn = async (request, tools) => {
    blocked = JSON.stringify(await tools.call('mcp__harness__start_run', { profile: 'mini', purpose: 'judge', params: {} }));
    await submit(request, tools);
  };
  r.respond(roles({ manager: [assignTo('experiment', ['H2'])], worker: [tryJudge], verifier: [report('pass')] }));
  await say(r, id);
  await until(
    () => tasksOf(r, id),
    (t) => t[0]?.state === 'CONCLUDED',
    '끝',
  );
  await r.idle();
  expect(blocked).toContain('확정된 판정 기준이 없는 주장입니다: H2');
  expect(await r.json<unknown[]>('GET', `/api/projects/${id}/harness/runs`)).toEqual([]);
});

test('에이전트가 「검증됨」을 적으면 검증을 부르지 않고 돌려보낸다', async () => {
  const { r, id } = await setup();
  const evidence =
    (mark: string): Turn =>
    async (request, tools) => {
      writeFileSync(join(request.cwd, 'governance/evidence.md'), `# 근거\n\n## E1 하나\n- 주장: H2\n- 방향: 미확정\n- 검증: ${mark}\n`);
      await submit(request, tools);
    };
  r.respond(roles({ manager: [assign], worker: [evidence('검증됨(내가)'), evidence('미검증')], verifier: [report('pass')] }));
  await say(r, id);
  const task = await merged(r, id);
  const detail = await r.json<HarnessTaskDetail>('GET', `/api/projects/${id}/harness/tasks/${task?.id}`);
  expect(detail.reports.map((x) => [x.verdict, x.issues[0]?.type])).toEqual([
    ['fail', '검증 표시'],
    ['pass', undefined],
  ]);
  expect(r.s.harnessStore.verifiedDigests(id).size).toBe(1);
});
