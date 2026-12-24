import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test } from 'bun:test';

import type { ReviewBoard } from '../src/api/review.ts';
import { sh } from '../src/harness/git.ts';
import { shellStatus } from '../src/shell/status.ts';
import { merged, report, roles, submit, type Turn, until } from './support/harness.ts';
import { fileVenue, PAPER, paperTurns, submissionSetup } from './support/submission.ts';

const LETTER = `심사자 1
이 논문은 여러 정책을 비교하였다.
1. 비교한 정책의 수가 적어 결론을 받치기 어려우니 비교군을 더하기 바란다.
2. 임계값을 0.5로 정한 까닭을 설명하기 바란다.`;
const WIDE = '비교한 정책의 수가 적어 결론을 받치기 어려우니 비교군을 더하기 바란다.';
const WHY = '임계값을 0.5로 정한 까닭을 설명하기 바란다.';

let done: (() => Promise<void> | void) | null = null;
afterEach(async () => {
  await done?.();
  done = null;
});

const one = (quote: string, need: 'change' | 'explain', ask: string) => ({
  reviewer: '심사자 1',
  quote,
  ask,
  major: need === 'change',
  need,
});
const SKIP = [{ quote: '이 논문은 여러 정책을 비교하였다.', why: '요약' }];
const ALL = [one(WIDE, 'change', '비교군을 더한다'), one(WHY, 'explain', '임계값의 까닭을 밝힌다')];

const fileComments =
  (comments: object[] = ALL, skipped: object[] = SKIP, replies: string[] = []): Turn =>
  async (_r, tools) => {
    replies.push(JSON.stringify(await tools.call('mcp__harness__file_comments', { comments, skipped })));
  };

/** 투고본을 내고 수정 요청을 받은 연구. */
async function revised(turns: Parameters<typeof roles>[0]) {
  const s = await submissionSetup();
  done = s.close;
  s.r.respond(roles({ ...paperTurns(1), venue: [fileVenue()], ...turns }));
  const venue = await s.add();
  const versionId = await s.freeze('1차');
  const today = new Date().toLocaleDateString('sv-SE');
  await s.r.json('POST', `${s.at}/venues/${venue.id}/submissions`, { versionId, on: today }, 201);
  const id = (await s.board()).venues[0]?.submissions[0]?.id ?? 0;
  const review = `${s.at}/submissions/${id}/review`;
  const get = () => s.r.json<ReviewBoard>('GET', review);
  const idle = () => until(get, (b) => b.reading !== 'RUNNING' && b.answering !== 'RUNNING', '심사 대응');
  return { ...s, venue, versionId, today, sent: id, review, get, idle };
}

test('심사평을 빈 폴더에서 의견으로 나누고, 지어낸 글은 받지 않고, 빠뜨린 글을 되묻는다', async () => {
  const replies: string[] = [];
  let seen: { files: string[]; tools: string[]; text: string } | null = null;
  const s = await revised({
    comments: [
      async (r, tools) => {
        seen = {
          files: readdirSync(r.cwd),
          tools: (r.allowedTools ?? []).filter((t) => t.startsWith('mcp__')),
          text: `${r.appendSystemPrompt}${r.prompt}`,
        };
        await fileComments([one('실험을 열 배로 늘리기 바란다.', 'change', '늘린다')], SKIP, replies)(r, tools);
        await fileComments(ALL.slice(0, 1), SKIP, replies)(r, tools);
        await fileComments(ALL, SKIP, replies)(r, tools);
      },
      () => {},
    ],
  });
  await s.r.json('PUT', s.review, { letter: ' ' }, 400);
  await s.r.json('PUT', `${s.at}/submissions/999/review`, { letter: LETTER }, 404);
  await s.r.json('PUT', s.review, { letter: LETTER }, 202);
  const b = await s.idle();
  expect(replies[0]).toContain('심사평에 그대로 있지 않은 글');
  expect(replies[1]).toContain(WHY);
  expect(replies[2]).toContain('받았습니다');
  expect(b).toMatchObject({ reading: 'DONE', leftover: [] });
  expect(b.comments.map((c) => [c.no, c.need, c.state, c.quote])).toEqual([
    [1, 'change', 'OPEN', WIDE],
    [2, 'explain', 'OPEN', WHY],
  ]);
  const got = seen as { files: string[]; tools: string[]; text: string } | null;
  expect(got?.files).toEqual([]);
  expect(got?.tools).toEqual(['mcp__harness__file_comments']);
  expect(got?.text).not.toContain('H2');
  expect((await s.messages()).some((m) => m.author === 'system' && m.text.includes('심사 의견 2개'))).toBe(true);

  // 의견을 내지 않고 끝나면 실패로 남고, 앞서 나눈 것은 그대로다
  await s.r.json('PUT', s.review, { letter: LETTER }, 202);
  expect(await s.idle()).toMatchObject({ reading: 'FAILED', comments: [{ no: 1 }, { no: 2 }] });
});

test('수정 기한을 적으면 마감이 되고, 낸 투고본 그대로는 준비가 끝난 것으로 보지 않는다', async () => {
  const s = await revised({});
  const patch = (body: object, status: number) => s.r.json('PATCH', `${s.at}/submissions/${s.sent}`, body, status);
  await patch({ result: 'REVISION', on: s.today, dueOn: '2020-01-01' }, 400);
  await patch({ result: 'REVISION', on: s.today, dueOn: '2099-05-01' }, 200);
  const v = (await s.board()).venues[0];
  expect(v).toMatchObject({ deadline: '2099-05-01', deadlineFixed: true });
  expect(v?.schedule.find((x) => x.id === 'freeze')?.done).toBe(false);
  expect(v?.schedule.find((x) => x.id === 'submit')?.done).toBe(false);
});

test('의견을 작업에 잇고, 고친 문장으로 답변 초안을 쓰고, 사람이 확인해 답변서를 받는다', async () => {
  const refused: string[] = [];
  let worker = '';
  let answers = '';
  const id = (prompt: string, ask: string) => Number(new RegExp(`의견 (\\d+) \\[[^\\]]*\\] ${ask}`).exec(prompt)?.[1]);
  const assignFor: Turn = async (r, tools) => {
    const no = id(`${r.appendSystemPrompt}${r.prompt}`, '비교군을 더한다');
    const base = { role: 'writer', title: '비교군 문단', claims: ['H2'], acceptance: '문단이 늘었다', reason: '심사 의견', next: [] };
    refused.push(JSON.stringify(await tools.call('mcp__harness__assign_task', { ...base, goal: `의견: ${WIDE}`, comments: [no] })));
    refused.push(JSON.stringify(await tools.call('mcp__harness__assign_task', { ...base, goal: '비교군을 적는다', comments: [999] })));
    await tools.call('mcp__harness__assign_task', { ...base, goal: '비교군을 적는다', comments: [no] });
  };
  const write: Turn = async (r, tools) => {
    worker = r.prompt;
    writeFileSync(join(r.cwd, 'paper/main.md'), `${PAPER}비교군을 하나 더해 42회 돌렸다.\n`);
    await submit(r, tools);
  };
  const replies: string[] = [];
  const file: Turn = async (r, tools) => {
    answers = r.prompt;
    const call = async (list: object[]) => replies.push(JSON.stringify(await tools.call('mcp__harness__file_answers', { answers: list })));
    await call([
      { no: 1, answer: '비교군을 더해 77회 돌렸습니다.', changes: [1], left: '' },
      { no: 2, answer: '미리 정한 값입니다.', changes: [9], left: '' },
    ]);
    await call([
      { no: 1, answer: '비교군을 더해 42회 돌렸습니다.', changes: [1], left: '' },
      { no: 2, answer: '미리 정한 값입니다.', changes: [], left: '' },
    ]);
  };
  const s = await revised({
    comments: [fileComments()],
    manager: [assignFor],
    worker: [write],
    blind: [],
    verifier: [report('pass')],
    answers: [file],
  });
  await s.r.json('PATCH', `${s.at}/submissions/${s.sent}`, { result: 'REVISION', on: s.today, dueOn: '2099-05-01' }, 200);
  await s.r.json('PUT', s.review, { letter: LETTER }, 202);
  await s.idle();
  // 나눈 의견을 알리면 다음 할 일을 정하는 쪽이 작업을 맡긴다
  await merged(s.r, s.id);
  await sh(['git', 'pull', '-q', 'origin', 'main'], s.dir);
  expect(refused[0]).toContain('비공개');
  expect(refused[1]).toContain('없는 심사 의견');
  expect(worker).toContain(WIDE);
  expect(worker).not.toContain(WHY);
  expect((await s.get()).comments.map((c) => c.state)).toEqual(['READY', 'OPEN']);

  // 자동 진행: 고칠 것이 끝났으니 초안을 쓴다
  s.r.s.harnessStore.updateSettings(s.id, { auto: 'ON' });
  s.r.s.rebuttal.tick();
  const b = await s.idle();
  s.r.s.harnessStore.updateSettings(s.id, { auto: 'OFF' });
  expect(answers).toContain('1. [paper/main.md 「요약」] 비교군을 하나 더해 42회 돌렸다.');
  expect(replies[0]).toContain('77');
  expect(replies[0]).toContain('바뀐 문장에 없는 번호');
  expect(replies[1]).toContain('모두 받았습니다');
  expect(b.answering).toBe('DONE');
  expect(b.comments).toMatchObject([
    {
      state: 'ANSWERED',
      stale: false,
      unknown: [],
      changes: [{ text: '비교군을 하나 더해 42회 돌렸다.' }],
      tasks: [{ title: '비교군 문단' }],
    },
    { state: 'ANSWERED', changes: [], tasks: [] },
  ]);
  const turns = () => shellStatus(s.r.s).turns.filter((t) => t.id.startsWith('reply-'));
  expect(turns()).toMatchObject([{ ask: '답변 확인', title: '가을 학회 심사 답변 2개' }]);

  const save = (i: number, body: object, status = 200) =>
    s.r.json<ReviewBoard>('PATCH', `${s.at}/review-comments/${b.comments[i]?.id}`, body, status);
  await save(1, { answer: '', confirmed: true }, 400);
  await save(0, { answer: b.comments[0]?.answer, confirmed: true });
  const after = await save(1, { answer: '사전 실험 전에 정한 값입니다.', confirmed: true });
  expect(after.comments.map((c) => c.state)).toEqual(['CONFIRMED', 'CONFIRMED']);
  expect(turns()).toEqual([]);
  // 이미 있는 답변은 덮지 않는다
  await s.r.json('POST', `${s.review}/answers`, {}, 400);
  const text = await (await s.r.call('GET', `${s.at}/submissions/${s.sent}/response.md`)).text();
  expect(text).toContain('# 심사 답변서: 가을 학회');
  expect(text).toContain(`> ${WIDE}`);
  expect(text).toContain('- 요약: “비교군을 하나 더해 42회 돌렸다.”');
  expect(text).not.toContain('확인하지 않은 답변');
  // 병합, 투고본, 답변까지 한 번에 지나가 오래 걸린다
}, 20_000);
