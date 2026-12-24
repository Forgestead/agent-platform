import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test } from 'bun:test';

import type { ManagerMessageView } from '../src/api/harness.ts';
import type { PaperView } from '../src/api/paper.ts';
import type { JournalView } from '../src/api/study.ts';
import type { AiUseView, SubmissionBoard, VenueView } from '../src/api/submission.ts';
import { sh } from '../src/harness/git.ts';
import { shellStatus } from '../src/shell/status.ts';
import { assign, merged, report, roles, setup as base, submit, type Turn, until } from './support/harness.ts';

const PAPER = '# 제목\n## 요약\n이 논문은 정책을 비교한다.\n';
const NOTICE = '논문 마감은 2027년 3월 1일이다. 논문은 6쪽 이내로 쓴다. 심사는 익명으로 한다.';

let done: (() => Promise<void> | void) | null = null;
afterEach(async () => {
  await done?.();
  done = null;
});

const rule = (text: string, quote: string, extra: object = {}) => ({ topic: 'length', text, quote, url: '', ...extra });
const fileVenue =
  (patch: object = {}, replies: string[] = []): Turn =>
  async (_r, tools) => {
    replies.push(
      JSON.stringify(
        await tools.call('mcp__harness__file_venue', {
          kind: 'conference',
          deadline: '2027-03-01',
          deadlineNote: '23:59',
          limits: { maxPages: 6, maxWords: null, abstractWords: null, abstractChars: null, anonymous: false },
          rules: [rule('6쪽 이내', '논문은 6쪽 이내로 쓴다.')],
          missing: ['AI 활용 규정'],
          changes: [],
          ...patch,
        }),
      ),
    );
  };
const fileForm =
  (verdict: 'ok' | 'bad' = 'ok'): Turn =>
  async (_r, tools) => {
    await tools.call('mcp__harness__file_form', { rules: [{ n: 1, verdict, note: '양식을 봤다' }], figures: [] });
  };

async function setup(options: { files?: Record<string, string>; now?: () => number } = {}) {
  const s = await base({
    ...options,
    files: {
      'governance/paths.json': JSON.stringify({ results: ['results/'], paper: ['paper/'] }),
      'paper/main.md': PAPER,
      'paper/CLAUDE.md': '지침',
      ...options.files,
    },
  });
  done = async () => {
    await s.r.idle();
    await s.r.close?.();
  };
  const at = `/api/projects/${s.id}`;
  const board = () => s.r.json<SubmissionBoard>('GET', `${at}/submission`);
  const read = () =>
    until(
      board,
      (b) => b.venues.every((v) => v.reading !== 'RUNNING' && v.report?.state !== 'RUNNING'),
      '투고처',
    ) as Promise<SubmissionBoard>;
  const add = async (body: object = { name: '가을 학회', notice: NOTICE }) => {
    await s.r.json('POST', `${at}/venues`, body, 201);
    return (await read()).venues.at(-1) as VenueView;
  };
  /** 점검과 모의 심사를 거쳐 투고본을 확정한다. 차례의 대답은 부르는 쪽이 준다. */
  const freeze = async (label: string) => {
    const view = () => s.r.json<PaperView>('GET', `${at}/paper`);
    for (const kind of ['trace', 'review'] as const) {
      await s.r.json('POST', `${at}/paper/${kind}`, {}, 202);
      await until(view, (v) => v[kind]?.state === 'DONE', kind);
    }
    await s.r.json('POST', `${at}/paper/versions`, { label, digest: (await view()).digest }, 201);
    return (await board()).versions[0]?.id ?? 0;
  };
  const messages = () => s.r.json<ManagerMessageView[]>('GET', `${at}/harness/messages`);
  return { ...s, at, board, read, add, freeze, messages };
}
const tracer: Turn = async (r, tools) => {
  const n = [...(/<문장>([\s\S]*)<\/문장>/.exec(r.prompt)?.[1]?.matchAll(/^\d+\. /gm) ?? [])].length;
  await tools.call('mcp__harness__check_sentences', {
    sentences: Array.from({ length: n }, (_, i) => ({
      n: i + 1,
      kind: 'plain',
      ok: true,
      evidence: [],
      sources: [],
      note: '',
      request: '',
    })),
  });
};
const paperTurns = (n: number) => ({
  tracer: Array.from({ length: n }, () => tracer),
  omissions: Array.from({ length: n }, (): Turn => async (_r, tools) => {
    await tools.call('mcp__harness__file_omissions', { omissions: [] });
  }),
  reviewer: Array.from({ length: n }, (): Turn => async (_r, tools) => {
    await tools.call('mcp__harness__file_review', { summary: '좋다', strengths: [], points: [], questions: [], recommendation: 'accept' });
  }),
});

test('투고처의 규정을 빈 폴더에서 웹 도구로 읽고, 붙여 넣은 공고에 없는 원문은 받지 않는다', async () => {
  const s = await setup();
  const replies: string[] = [];
  let seen: { cwd: string; files: string[]; tools: readonly string[]; system: string } | null = null;
  s.r.respond(
    roles({
      venue: [
        async (r, tools) => {
          seen = { cwd: r.cwd, files: readdirSync(r.cwd), tools: r.allowedTools ?? [], system: `${r.appendSystemPrompt}${r.prompt}` };
          await fileVenue({ rules: [rule('8쪽 이내', '논문은 8쪽 이내로 쓴다.')] }, replies)(r, tools);
          await fileVenue({}, replies)(r, tools);
        },
      ],
    }),
  );
  await s.r.json('POST', `${s.at}/venues`, { name: '학회' }, 400);
  await s.r.json('POST', `${s.at}/venues`, { name: '학회', url: 'file:///etc/passwd' }, 400);
  const v = await s.add();
  expect(replies[0]).toContain('붙여 넣은 공고에 없습니다');
  expect(v).toMatchObject({ reading: 'DONE', kind: 'conference', deadline: '2027-03-01', missing: ['AI 활용 규정'], stale: false });
  expect(v.schedule.at(-1)).toMatchObject({ id: 'submit', by: '2027-02-28', done: false });
  const got = seen as { cwd: string; files: string[]; tools: readonly string[]; system: string } | null;
  expect(got?.files).toEqual([]);
  expect(got?.tools).toContain('WebFetch');
  expect(got?.tools.filter((t) => t.startsWith('mcp__'))).toEqual(['mcp__harness__file_venue']);
  // 바깥 문서를 읽는 세션에는 연구의 내용을 주지 않는다
  expect(got?.system).not.toContain('H2');
  expect(existsSync(got?.cwd ?? '')).toBe(false);
});

test('다시 읽으면 달라진 것을 알리고, 직접 적은 마감일은 바꾸지 않는다', async () => {
  const s = await setup();
  s.r.respond(roles({ venue: [fileVenue(), fileVenue({ deadline: '2027-03-08' }), () => {}, fileVenue({ deadline: '2027-04-01' })] }));
  const v = await s.add();
  await s.r.json('POST', `${s.at}/venues/${v.id}/read`, {}, 202);
  expect((await s.read()).venues[0]).toMatchObject({ deadline: '2027-03-08', changes: ['마감: 2027-03-01에서 2027-03-08'] });
  expect((await s.messages()).some((m) => m.text.includes('2027-03-08'))).toBe(true);
  await s.r.json('PATCH', `${s.at}/venues/${v.id}`, { deadline: '2027-02-30' }, 400);
  await s.r.json('PATCH', `${s.at}/venues/${v.id}`, { deadline: '2027-03-05' }, 200);
  // 의견 없이 끝나면 실패로 남고, 앞서 읽은 것은 그대로다
  await s.r.json('POST', `${s.at}/venues/${v.id}/read`, {}, 202);
  expect((await s.read()).venues[0]).toMatchObject({ reading: 'FAILED', deadline: '2027-03-05', rules: [{ text: '6쪽 이내' }] });
  await s.r.json('POST', `${s.at}/venues/${v.id}/read`, {}, 202);
  expect((await s.read()).venues[0]).toMatchObject({ reading: 'DONE', deadline: '2027-03-05', deadlineFixed: true });
  await s.r.json('DELETE', `${s.at}/venues/${v.id}`, undefined, 200);
  expect((await s.board()).venues).toEqual([]);
});

test('확정한 투고본의 양식을 점검하고, 파일과 점검표를 내려받고, 낸 기록과 결과를 남긴다', async () => {
  const s = await setup();
  let desk: string[] = [];
  s.r.respond(
    roles({
      ...paperTurns(1),
      venue: [fileVenue(), fileVenue()],
      form: [
        async (r, tools) => {
          desk = readdirSync(join(r.cwd, 'paper'));
          await fileForm()(r, tools);
        },
      ],
    }),
  );
  const v = await s.add();
  const other = await s.add({ name: '겨울 학회', url: 'https://conf.example.org/cfp', notice: NOTICE });
  const versionId = await s.freeze('1차');
  await s.r.json('POST', `${s.at}/venues/${v.id}/form`, { versionId }, 202);
  const b = await s.read();
  expect(desk).toEqual(['main.md']);
  expect(b.venues[0]?.report).toMatchObject({ state: 'DONE', versionId, outdated: false });
  expect(b.venues[0]?.report?.checks.map((c) => `${c.by} ${c.state} ${c.label}`)).toEqual([
    'server warn 쪽수',
    'server info 본문 단어 수',
    'server info 초록 단어 수',
    'agent ok 분량: 6쪽 이내',
  ]);
  expect(b.venues[0]?.schedule.filter((x) => !x.done).map((x) => x.id)).toEqual(['submit']);
  expect(shellStatus(s.r.s).turns).toMatchObject([{ ask: '논문 제출', title: '가을 학회 (마감 2027-03-01)' }]);

  const zip = await s.r.call('GET', `${s.at}/paper/versions/1/files.zip`);
  expect(zip.headers.get('content-type')).toBe('application/zip');
  const file = join(s.dir, '..', 'got.zip');
  writeFileSync(file, new Uint8Array(await zip.arrayBuffer()));

  const text = Buffer.from(await Bun.file(file).arrayBuffer()).toString('latin1');
  expect(text).toContain('paper/main.md');
  expect(text).not.toContain('CLAUDE.md');
  const list = await (await s.r.call('GET', `${s.at}/venues/${v.id}/checklist.md`)).text();
  expect(list).toContain('공고에서 찾지 못한 것: AI 활용 규정');
  expect(list).toContain('투고본: 1 1차');

  const today = new Date().toLocaleDateString('sv-SE');
  const send = (venueId: number, body: object, status: number) => s.r.json('POST', `${s.at}/venues/${venueId}/submissions`, body, status);
  await send(v.id, { versionId, on: '2999-01-01' }, 400);
  await send(v.id, { versionId, on: today }, 201);
  await send(v.id, { versionId, on: today }, 409);
  // 다른 곳에서 심사 중이면 알고 있다고 답해야 받는다
  await send(other.id, { versionId, on: today }, 409);
  await s.r.json('DELETE', `${s.at}/venues/${v.id}`, undefined, 409);
  expect(shellStatus(s.r.s).turns).toEqual([]);
  const id = (await s.board()).venues[0]?.submissions[0]?.id ?? 0;
  await s.r.json('PATCH', `${s.at}/submissions/${id}`, { result: 'WIN', on: today }, 400);
  await s.r.json('PATCH', `${s.at}/submissions/${id}`, { result: 'REJECTED', on: today, note: '비교군이 적다' }, 200);
  await send(other.id, { versionId, on: today }, 201);
  const { entries } = await s.r.json<JournalView>('GET', `${s.at}/harness/journal`);
  expect(entries.filter((e) => e.title.startsWith('투고')).map((e) => e.title)).toEqual(
    expect.arrayContaining(['투고: 가을 학회', '투고 결과: 게재 거절', '투고: 겨울 학회']),
  );
});

test('자동 진행: 가까운 마감의 규정을 다시 읽고, 늦은 단계를 한 번만 알리고, 마감 알림을 낸다', async () => {
  let clock = new Date('2027-01-05T10:00:00').getTime();
  const s = await setup({ now: () => clock });
  s.r.respond(roles({ venue: [fileVenue(), fileVenue({ changes: ['분량이 바뀌었다'] })] }));
  await s.add();

  s.r.s.harnessStore.updateSettings(s.id, { auto: 'ON' });
  await s.r.s.submission.tick();
  const late = async () => (await s.messages()).filter((m) => m.text.includes('일정이 늦었습니다'));
  expect(await late()).toHaveLength(0);
  clock = new Date('2027-02-20T10:00:00').getTime();
  await s.r.s.submission.tick();
  const v = (await s.read()).venues[0];
  expect(v).toMatchObject({ changes: ['분량이 바뀌었다'], daysLeft: 9, stale: false });
  expect(v?.schedule.filter((x) => x.late).map((x) => x.id)).toEqual(['claims', 'trace', 'review']);
  await s.r.s.submission.tick();
  expect(await late()).toHaveLength(1);
  const notices = () => shellStatus(s.r.s).notices.filter((n) => n.id.startsWith('deadline-'));
  expect(notices()).toMatchObject([{ title: '가을 학회 투고 마감 9일 전입니다', push: '투고 마감' }]);
  const first = notices()[0]?.id;
  clock = new Date('2027-02-27T10:00:00').getTime();
  expect(notices()[0]?.id).not.toBe(first);
  clock = new Date('2027-03-02T10:00:00').getTime();
  expect(notices()).toEqual([]);
  s.r.s.harnessStore.updateSettings(s.id, { auto: 'OFF' });
});

test('AI 활용 기록: 병합한 작업이 더한 문장과 쓴 모델을 센다', async () => {
  const s = await setup();
  const write: Turn = async (r, tools) => {
    writeFileSync(join(r.cwd, 'paper/main.md'), `${PAPER}## 결론\n에이전트가 쓴 문장이다.\n`);
    await submit(r, tools);
  };
  s.r.respond(roles({ manager: [assign], worker: [write], blind: [], verifier: [report('pass')] }));
  await s.r.json('POST', `${s.at}/harness/messages`, { text: '시작' }, 201);
  await merged(s.r, s.id);
  await sh(['git', 'fetch', '-q', 'origin'], s.dir);
  const v = await s.r.json<AiUseView>('GET', `${s.at}/paper/ai-use`);
  expect(v.versionNo).toBeNull();
  expect(v.sections).toEqual([
    { path: 'paper/main.md', section: '요약', total: 1, byAgent: 0 },
    { path: 'paper/main.md', section: '결론', total: 1, byAgent: 1 },
  ]);
  expect(v.models.flatMap((m) => m.uses)).toEqual(expect.arrayContaining(['원고 작성', '작업 계획', '결과 검증']));
  expect(v.drafts.ko).toContain('「결론」');
});
