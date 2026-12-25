import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, setDefaultTimeout, test } from 'bun:test';

import type { ClaimStatus, HarnessStatusView, LoopView, ManagerMessageView, TaskView } from '../src/api/harness.ts';
import type { PaperView } from '../src/api/paper.ts';
import type { ReviewBoard } from '../src/api/review.ts';
import type { SetupView } from '../src/api/setup.ts';
import type { JournalView } from '../src/api/study.ts';
import type { SubmissionBoard } from '../src/api/submission.ts';
import type { ProjectView } from '../src/api/views.ts';
import { sh } from '../src/harness/git.ts';
import { report, roles, submit, type Turn, until } from './support/harness.ts';
import { type HttpRig, httpRig } from './support/http.ts';
import { DRAFT, PROPOSAL } from './support/setup.ts';
import { FakeHost, StudyGit } from './support/study.ts';
import { fileVenue, paperTurns } from './support/submission.ts';

/** 한 연구를 주제 입력부터 심사 답변과 닫기까지 잇는다. 단계마다의 규칙은 각 시험이 보고, 여기서는 앞 단계의 기록이 뒤로 이어지는지 본다. */
setDefaultTimeout(120_000);

let rig: HttpRig | null = null;
afterEach(async () => {
  await rig?.idle();
  await rig?.close();
  rig = null;
});

const LETTER = '심사자 1\n1. 캐시 크기를 바꾼 까닭이 본문에 없으니 이유를 밝히기 바란다.';
const QUOTE = '캐시 크기를 바꾼 까닭이 본문에 없으니 이유를 밝히기 바란다.';

test('주제에서 시작해 기준 문서, 스스로 한 작업, 원고, 투고, 심사 답변, 닫기까지 이어진다', async () => {
  const host = new FakeHost();
  const r = httpRig({ harness: { git: new StudyGit(), gitHost: host, ciPollMs: 5, ciTimeoutMs: 5000 } });
  rig = r;
  const root = r.folder('cache');
  const origin = join(root, '..', 'cache-origin.git');
  host.origin = origin;
  mkdirSync(join(root, 'results'), { recursive: true });
  writeFileSync(join(root, 'results', 'latency.csv'), 'size,p99\n1,100\n2,80\n');

  const assign =
    (role: string, title: string, comments = false): Turn =>
    async (q, tools) => {
      const no = Number(/의견 (\d+) \[/.exec(`${q.appendSystemPrompt}${q.prompt}`)?.[1]);
      await tools.call('mcp__harness__assign_task', {
        role,
        title,
        goal: '맡은 문단을 쓴다',
        claims: ['H1'],
        acceptance: '문단이 있다',
        reason: 'H1을 원고로 옮길 차례다',
        next: [],
        ...(comments ? { comments: [no] } : {}),
      });
    };
  const write =
    (text: string): Turn =>
    async (q, tools) => {
      mkdirSync(join(q.cwd, 'paper'), { recursive: true });
      const path = join(q.cwd, 'paper', 'main.md');
      writeFileSync(path, `${existsSync(path) ? readFileSync(path, 'utf8') : '# 캐시\n## 결과\n'}${text}\n`);
      await submit(q, tools);
    };
  const seen: string[] = [];
  const harness = roles({
    ...paperTurns(2),
    manager: [assign('writer', 'Draft the result'), assign('writer', 'Explain the sizes', true)],
    worker: [
      async (q, tools) => {
        seen.push(q.prompt);
        await write('캐시를 두 배로 늘리면 느린 요청이 줄어든다.')(q, tools);
      },
      write('캐시 크기는 메모리 예산이 허락하는 두 값으로 정했다.'),
    ],
    verifier: [report('pass'), report('pass')],
    venue: [fileVenue()],
    comments: [
      async (_q, tools) => {
        await tools.call('mcp__harness__file_comments', {
          comments: [{ reviewer: '심사자 1', quote: QUOTE, ask: '크기를 정한 이유를 쓴다', major: true, need: 'change' }],
          skipped: [],
        });
      },
    ],
    answers: [
      async (_q, tools) => {
        await tools.call('mcp__harness__file_answers', {
          answers: [{ no: 1, answer: '크기를 정한 이유를 결과 절에 더했습니다.', changes: [1], left: '' }],
        });
      },
    ],
  });
  r.respond(async (q, tools) => {
    const has = (name: string) => (q.allowedTools ?? []).includes(name);
    if (has('mcp__research__propose_claims')) {
      await tools.call('mcp__research__propose_claims', PROPOSAL);
      return {};
    }
    if (has('mcp__research__save_direction')) {
      await tools.call('mcp__research__save_direction', DRAFT);
      return {};
    }
    if (has('mcp__harness__file_objections')) {
      await tools.call('mcp__harness__file_objections', { notes: [1, 2].map((no) => ({ no, weakness: '약하다', check: '확인' })) });
      return {};
    }
    return harness(q, tools);
  });

  // 1. 주제, 주장, 기준 문서
  const made = await r.json<{ project: { id: number } }>('POST', '/api/projects', { path: root, setup: true }, 201);
  const at = `/api/projects/${made.project.id}`;
  const step = (method: string, path: string, body: unknown, status = 200) =>
    r.json<{ setup: SetupView }>(method, `${at}/setup${path}`, body, status);
  await step('PUT', '/brief', { topic: '캐시 크기와 지연' }, 202);
  await r.idle();
  await step('PUT', '/claim', { claim: PROPOSAL.candidates[0]?.claim }, 202);
  await r.idle();
  for (const cmd of [
    ['init', '-q', '--bare', '-b', 'main', origin],
    ['init', '-q', '-b', 'main'],
    ['config', 'user.name', 'Tester'],
    ['config', 'user.email', 'tester@example.invalid'],
    ['config', 'commit.gpgsign', 'false'],
    ['remote', 'add', 'origin', origin],
  ]) {
    await sh(['git', ...cmd], root);
  }
  await step('POST', '/build', {});
  await sh(['git', 'add', '-A'], root);
  await sh(['git', 'commit', '-q', '-m', 'add results'], root);
  expect((await step('POST', '/publish', {})).setup.publish).toMatchObject({ pushed: true, uncommitted: 0 });

  // 2. 에이전트가 스스로 한 바퀴 돈다. 만든 훅과 규칙을 그대로 지난다
  const loop = () => r.json<LoopView>('GET', `${at}/harness/loop`);
  await r.json('PATCH', `${at}/harness/loop`, { dailyRounds: 1 });
  await r.json('POST', `${at}/harness/loop/start`, {});
  const rested = await until(loop, (v) => v.hold !== null, '한 바퀴');
  await r.idle();
  expect(rested.recent[0]).toMatchObject({ reason: 'H1을 원고로 옮길 차례다', claims: ['H1'] });
  expect((await r.json<TaskView[]>('GET', `${at}/harness/tasks`)).map((t) => t.state)).toEqual(['MERGED']);
  // 방향을 잡을 때 정한 판정 기준과 증거가 첫 작업의 자료로 간다
  expect(seen[0]).toContain('10% 이상 줄면 지지');
  expect(seen[0]).toContain('예비 측정');
  expect(seen[0]).toContain('P99 20% 감소');
  await r.json('POST', `${at}/harness/loop/pause`, {});

  const stage = async () => (await r.json<ProjectView[]>('GET', '/api/projects')).find((p) => p.id === made.project.id)?.stage;

  // 3. 원고 점검, 투고본, 투고
  const paper = () => r.json<PaperView>('GET', `${at}/paper`);
  const freeze = async (label: string) => {
    for (const kind of ['trace', 'review'] as const) {
      await r.json('POST', `${at}/paper/${kind}`, {}, 202);
      await until(paper, (v) => v[kind]?.state !== 'RUNNING', kind);
    }
    await r.json('POST', `${at}/paper/versions`, { label, digest: (await paper()).digest }, 201);
  };
  await freeze('첫 투고');
  const board = () => r.json<SubmissionBoard>('GET', `${at}/submission`);
  await r.json(
    'POST',
    `${at}/venues`,
    { name: '학회', notice: '논문 마감은 2027년 3월 1일이다. 논문은 6쪽 이내로 쓴다. 심사는 익명으로 한다.' },
    201,
  );
  const venue = (await until(board, (b) => b.venues[0]?.reading === 'DONE', '투고처')).venues[0];
  const today = new Date().toLocaleDateString('sv-SE');
  const first = (await board()).versions[0]?.id;
  await r.json('POST', `${at}/venues/${venue?.id}/submissions`, { versionId: first, on: today }, 201);
  expect(await stage()).toBe('SUBMISSION');
  const sent = (await board()).venues[0]?.submissions[0]?.id;

  // 4. 심사평, 고치는 작업, 답변
  await r.json('PATCH', `${at}/submissions/${sent}`, { result: 'REVISION', on: today, dueOn: '2099-01-01' });
  await r.json('PUT', `${at}/submissions/${sent}/review`, { letter: LETTER }, 202);
  expect(await stage()).toBe('REVIEW');
  const review = () => r.json<ReviewBoard>('GET', `${at}/submissions/${sent}/review`);
  await until(review, (b) => b.reading === 'DONE', '의견');
  // 일시정지한 연구는 알림만으로 움직이지 않는다. 사람이 말하면 한다
  await r.json('POST', `${at}/harness/messages`, { text: '심사 의견을 반영해 줘' }, 201);
  await r.json('POST', `${at}/harness/loop/start`, {});
  await until(review, (b) => b.comments[0]?.state === 'READY', '의견 반영');
  r.s.rebuttal.tick();
  const answered = await until(review, (b) => b.comments[0]?.state === 'ANSWERED', '답변');
  expect(answered.comments[0]).toMatchObject({
    changes: [{ text: '캐시 크기는 메모리 예산이 허락하는 두 값으로 정했다.' }],
    tasks: [{ title: 'Explain the sizes' }],
  });
  await r.json('POST', `${at}/harness/loop/pause`, {});
  await r.idle();
  expect(host.prs.every((p) => !p.body.includes(QUOTE))).toBe(true);
  await freeze('수정본');
  expect((await board()).venues[0]?.schedule.find((x) => x.id === 'freeze')?.done).toBe(true);

  // 5. 일지에 모두 남고, 닫으면 읽을 수만 있다
  const titles = (await r.json<JournalView>('GET', `${at}/harness/journal`)).entries.map((e) => e.title).join('\n');
  for (const t of ['투고: 학회', '투고 결과: 수정 요청']) {
    expect(titles).toContain(t);
  }
  await r.json('POST', `${at}/close`, { as: 'SUBMITTED', note: '냈다' });
  expect((await review()).comments).toHaveLength(1);
  await r.json('PUT', `${at}/submissions/${sent}/review`, { letter: LETTER }, 409);
  const messages = await r.json<ManagerMessageView[]>('GET', `${at}/harness/messages`);
  expect(messages.some((m) => m.text.includes('실패'))).toBe(false);
});
