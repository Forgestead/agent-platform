import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import { afterEach, expect, test } from 'bun:test';

import type { ManagerMessageView } from '../src/api/harness.ts';
import type { PaperView, SentenceView } from '../src/api/paper.ts';
import type { JournalView } from '../src/api/study.ts';
import { evidenceDigest } from '../src/harness/evidence-check.ts';
import { sh } from '../src/harness/git.ts';
import { parseEntries } from '../src/harness/governance.ts';
import { roles, setup as base, type Turn, until } from './support/harness.ts';

const EVIDENCE = [
  '# 근거',
  '',
  '## E1 위반율이 준다',
  '- 주장: H2',
  '- 방향: 지지',
  '- 종류: 실측',
  '- 내용: 위반율 0.12, 기준 0.24',
  '',
  '## E2 비용은 늘었다',
  '- 주장: H2',
  '- 방향: 반박',
  '- 종류: 실측',
  '- 내용: 비용 30% 증가',
  '',
].join('\n');
const PAPER = [
  '# 제목',
  '## 서론',
  '이 논문은 정책을 비교한다.',
  '## 결과',
  '위반율은 0.12로 기준의 0.24보다 낮다. 응답 시간은 45 ms 이다.',
  '',
].join('\n');

let done: (() => Promise<void> | void) | null = null;
afterEach(async () => {
  await done?.();
  done = null;
});

async function setup(files: Record<string, string> = {}, now?: () => number) {
  const s = await base({
    files: {
      'governance/evidence.md': EVIDENCE,
      'governance/paths.json': JSON.stringify({ results: ['results/'], paper: ['paper/'] }),
      'paper/main.md': PAPER,
      'paper/fig.png': 'png',
      'paper/CLAUDE.md': '지침',
      ...files,
    },
    ...(now === undefined ? {} : { now }),
  });
  done = async () => {
    await s.r.idle();
    await s.r.close?.();
  };
  const verify = (ids: string[]) =>
    s.r.s.harnessStore.addEvidenceChecks(
      s.id,
      parseEntries(EVIDENCE)
        .filter((e) => ids.includes(e.id))
        .map((e) => ({ evidenceId: e.id, digest: evidenceDigest(e) })),
      { taskId: 1, reportId: 1 },
    );
  const url = `/api/projects/${s.id}/paper`;
  const view = () => s.r.json<PaperView>('GET', url);
  const run = async (kind: 'trace' | 'review') => {
    await s.r.json('POST', `${url}/${kind}`, {}, 202);
    return until(view, (v) => v[kind]?.state !== 'RUNNING', kind);
  };
  /** 연구 저장소 main 을 고친다. */
  const push = async (path: string, text: string) => {
    writeFileSync(join(s.dir, path), text);
    for (const cmd of [
      ['add', '-A'],
      ['commit', '-q', '-m', 'edit'],
      ['push', '-q', 'origin', 'HEAD:main'],
    ]) {
      const r = await sh(['git', ...cmd], s.dir);
      if (r.code !== 0) {
        throw new Error(r.err || r.out);
      }
    }
  };
  const messages = () => s.r.json<ManagerMessageView[]>('GET', `/api/projects/${s.id}/harness/messages`);
  return { ...s, verify, url, view, run, push, messages };
}

type Answer = Partial<{ kind: string; ok: boolean; evidence: string[]; sources: unknown[]; note: string; request: string }>;
const answer = (n: number, a: Answer) => ({ n, kind: 'plain', ok: true, evidence: [], sources: [], note: '', request: '', ...a });
const check =
  (answers: Answer[], replies: string[] = []): Turn =>
  async (_r, tools) => {
    replies.push(JSON.stringify(await tools.call('mcp__harness__check_sentences', { sentences: answers.map((a, i) => answer(i + 1, a)) })));
  };
const noOmissions: Turn = async (_r, tools) => {
  await tools.call('mcp__harness__file_omissions', { omissions: [] });
};
const review =
  (points: unknown[] = []): Turn =>
  async (_r, tools) => {
    await tools.call('mcp__harness__file_review', {
      summary: '정책을 비교한 논문이다',
      strengths: ['비교가 분명하다'],
      points,
      questions: [],
      recommendation: 'minor',
    });
  };
const at = (v: PaperView, text: string) => v.sentences.find((s) => s.text.includes(text)) as SentenceView;

test('문장마다 근거를 잇고, 문제가 남으면 확정하지 못한다. 고치거나 이유를 적고 넘기면 확정한다', async () => {
  const s = await setup();
  s.verify(['E1', 'E2']);
  const before = await s.view();
  expect(before.files).toEqual(['paper/main.md']);
  expect(before.counts).toMatchObject({ UNCHECKED: 3 });
  s.r.respond(
    roles({
      tracer: [
        check([
          {},
          { kind: 'result', evidence: ['E1'] },
          { kind: 'result', ok: false, note: '45 ms 의 근거가 없다', request: '근거를 잇거나 뺀다' },
        ]),
      ],
      omissions: [noOmissions],
      reviewer: [review()],
    }),
  );
  const traced = await s.run('trace');
  expect(traced.trace).toMatchObject({ state: 'DONE', current: true, result: { total: 3, checked: 3, problems: 1, left: 0 } });
  expect(at(traced, '0.12')).toMatchObject({ state: 'OK', evidence: ['E1'], line: 5, section: '결과' });
  expect(at(traced, '45 ms')).toMatchObject({ state: 'PROBLEM', request: '근거를 잇거나 뺀다' });
  // 검증된 반박 근거를 원고가 다루지 않는다
  expect(traced.missing).toEqual([{ id: 'E2', title: '비용은 늘었다', accepted: null }]);
  expect((await s.messages()).some((m) => m.text.includes('45 ms'))).toBe(true);
  await s.run('review');
  const freeze = (digest: string, status: number) => s.r.json('POST', `${s.url}/versions`, { label: '1차 투고', digest }, status);
  await freeze(traced.digest, 400);
  await s.r.json('POST', `${s.url}/accept`, { key: at(traced, '45 ms').digest, reason: ' ' }, 400);
  await s.r.json('POST', `${s.url}/accept`, { key: at(traced, '45 ms').digest, reason: '로그에서 직접 확인' }, 200);
  await s.r.json('POST', `${s.url}/accept`, { key: 'evidence:E2', reason: '부록에 따로 싣는다' }, 200);
  const ready = await s.view();
  expect(ready.blockers).toEqual([]);
  expect(at(ready, '45 ms')).toMatchObject({ state: 'ACCEPTED', accepted: '로그에서 직접 확인' });
  await freeze('다른 원고', 409);
  await freeze(ready.digest, 201);
  expect((await s.view()).versions).toMatchObject([{ no: 1, label: '1차 투고', current: true, files: ['paper/main.md'] }]);
  const { entries } = await s.r.json<JournalView>('GET', `/api/projects/${s.id}/harness/journal`);
  expect(entries.filter((e) => e.kind === 'paper').map((e) => e.title)).toEqual([
    '투고본 1 확정: 1차 투고',
    '모의 심사: 조금 고치면 게재 가능',
    '원고 근거 확인',
  ]);
});

test('바뀐 문장과 근거가 바뀐 문장만 다시 본다', async () => {
  const s = await setup();
  s.verify(['E1', 'E2']);
  const prompts: string[] = [];
  const keep =
    (t: Turn): Turn =>
    async (r, tools) => {
      prompts.push(r.prompt);
      await t(r, tools);
    };
  s.r.respond(
    roles({
      tracer: [
        keep(check([{}, { kind: 'result', evidence: ['E1'] }, { kind: 'result', evidence: ['E1'], note: 'E1 의 로그에서 계산' }])),
        keep(check([{ kind: 'result', evidence: ['E2'] }])),
        keep(
          check([
            { kind: 'result', evidence: ['E1'] },
            { kind: 'result', evidence: ['E1'], note: '계산' },
          ]),
        ),
      ],
      omissions: [noOmissions, noOmissions, noOmissions],
    }),
  );
  await s.run('trace');
  await s.push('paper/main.md', PAPER.replace('45 ms 이다.', '45 ms 이다. 비용은 30% 늘었다.'));
  const second = await s.run('trace');
  expect(second.counts).toMatchObject({ OK: 4, UNCHECKED: 0 });
  expect(second.missing).toEqual([]);
  const asked = /<문장>([\s\S]*)<\/문장>/.exec(prompts[1] ?? '')?.[1] ?? '';
  expect(asked).toContain('비용은 30%');
  expect(asked).not.toContain('0.12');
  // 근거의 수가 바뀌면 이은 문장이 모두 다시 볼 것이 된다
  await s.push('governance/evidence.md', EVIDENCE.replace('위반율 0.12', '위반율 0.15'));
  await sh(['git', 'fetch', '-q', 'origin'], s.dir);
  expect(at(await s.view(), '0.12').state).toBe('STALE');
  // 새 수는 아직 검증되지 않아, 맞다고 해도 검증을 기다린다. 수가 근거에 없으면 까닭 없이 받지 않는다
  const third = await s.run('trace');
  expect(at(third, '0.12').state).toBe('STALE');
  expect(at(third, '45 ms')).toMatchObject({ state: 'UNVERIFIED' });
  expect(at(third, '45 ms').note).toContain('검증되지 않은 근거');
  expect(third.blockers.join()).toContain('검증되지 않은 근거');
  // 근거가 검증되면 다시 묻지 않고 「근거 확인」이 된다
  s.r.s.harnessStore.addEvidenceChecks(
    s.id,
    parseEntries(EVIDENCE.replace('위반율 0.12', '위반율 0.15')).map((e) => ({ evidenceId: e.id, digest: evidenceDigest(e) })),
    { taskId: 1, reportId: 1 },
  );
  expect(at(await s.view(), '45 ms')).toMatchObject({ state: 'OK' });
});

test('서버가 답을 다시 본다: 수가 든 일반 서술, 근거 없는 결과, 서재에 원문이 없는 인용', async () => {
  const s = await setup({ 'paper/main.md': '위반율은 0.12 이다. 기존 방법은 느리다 [@kim]. 셋째 문장이다.\n' });
  s.verify(['E1']);
  const replies: string[] = [];
  const source = { referenceId: 999, quote: 'slow', page: 1 };
  s.r.respond(
    roles({
      tracer: [
        async (r, tools) => {
          await check([{}, { kind: 'cited' }, { kind: 'design' }], replies)(r, tools);
          await check([{ kind: 'result' }], replies)(r, tools);
          await check(
            [
              { kind: 'result', evidence: ['E9'], note: '표에서' },
              { kind: 'cited', sources: [source] },
            ],
            replies,
          )(r, tools);
        },
      ],
      omissions: [noOmissions],
    }),
  );
  const v = await s.run('trace');
  expect(replies[0]).toContain('0개를 받았습니다');
  expect(replies[0]).toContain('plain이 될 수 없습니다');
  expect(replies[1]).toContain('남은 번호: 1, 2, 3');
  expect(at(v, '0.12')).toMatchObject({ state: 'PROBLEM', evidence: [] });
  expect(at(v, '느리다')).toMatchObject({ state: 'PROBLEM', sources: [] });
  expect(at(v, '셋째').state).toBe('UNCHECKED');
  expect(v.trace?.result).toMatchObject({ checked: 2, left: 1 });
});

test('모의 심사는 원고 파일만 있는 폴더에서 하고, 연구의 기록과 도구를 받지 않는다', async () => {
  const s = await setup();
  let seen: { cwd: string; files: string[]; tools: readonly string[]; system: string } | null = null;
  s.r.respond(
    roles({
      reviewer: [
        async (r, tools) => {
          seen = {
            cwd: r.cwd,
            files: [...readdirSync(r.cwd), ...readdirSync(join(r.cwd, 'paper')).map((f) => `paper/${f}`)].sort(),
            tools: r.allowedTools ?? [],
            system: r.appendSystemPrompt ?? '',
          };
          await review([{ severity: 'major', where: '결과', point: '비교군이 하나다', suggestion: '늘린다' }])(r, tools);
        },
      ],
    }),
  );
  const v = await s.run('review');
  const got = seen as { cwd: string; files: string[]; tools: readonly string[]; system: string } | null;
  expect(got?.files).toEqual(['paper', 'paper/fig.png', 'paper/main.md']);
  expect(got?.tools.filter((t) => t.startsWith('mcp__'))).toEqual(['mcp__harness__file_review']);
  expect(got?.system).not.toContain('하위 주장');
  expect(existsSync(got?.cwd ?? '')).toBe(false);
  expect(v.review).toMatchObject({ state: 'DONE', current: true, result: { recommendation: 'minor' } });
  expect((await s.messages()).some((m) => m.text.includes('비교군이 하나다'))).toBe(true);
});

test('자동 진행: 원고가 바뀌면 점검하고, 문제가 없으면 모의 심사까지 한다. 같은 원고를 되풀이하지 않는다', async () => {
  const s = await setup({ 'paper/main.md': '이 논문은 정책을 비교한다.\n' });
  s.r.respond(roles({ tracer: [check([{}])], omissions: [noOmissions], reviewer: [review()] }));
  s.r.s.harnessStore.updateSettings(s.id, { auto: 'ON' });
  await s.r.s.paper.tick();
  await until(s.view, (v) => v.trace?.state === 'DONE', '점검');
  await s.r.s.paper.tick();
  await until(s.view, (v) => v.review?.state === 'DONE', '심사');
  await s.r.s.paper.tick();
  expect(s.r.s.jobs.store.list({ scope: String(s.id), kinds: ['H_PAPER'] })).toHaveLength(2);
});

test('원고가 없으면 까닭을 알리고, 의견 없이 끝난 점검은 실패로 남아 다시 할 수 있다', async () => {
  const s = await setup({ 'paper/main.md': '' });
  await s.r.json('POST', `${s.url}/trace`, {}, 400);
  await s.push('paper/main.md', '이 논문은 정책을 비교한다.\n');
  s.r.respond(roles({ tracer: [() => {}, check([{}])], omissions: [() => {}, noOmissions] }));
  expect((await s.run('trace')).trace?.state).toBe('FAILED');
  expect((await s.run('trace')).trace?.state).toBe('DONE');
});

test('사용량 한도로 끊긴 점검은 이미 본 문장을 다시 묻지 않고 이어 간다. 앞에서 정한 문제는 다음 묶음에 준다', async () => {
  const lines = Array.from({ length: 32 }, (_, i) => `문장 ${String.fromCharCode(0xac00 + i * 28)} 이다.`);
  const s = await setup({ 'paper/main.md': `${lines.join('\n\n')}\n` });
  const asked: string[] = [];
  const first = check(
    lines
      .slice(0, 30)
      .map((_, i) => (i === 0 ? { ok: false, note: '근거가 없다', request: '근거를 잇는다' } : { kind: 'design', note: 'paper/main.md' })),
  );
  s.r.respond(
    roles({
      tracer: [
        first,
        () => {
          throw new UsageLimitError('5시간 한도', new Date(Date.now() + 3_600_000), 1);
        },
        async (request, tools) => {
          asked.push(request.prompt);
          await check([
            { kind: 'design', note: 'paper/main.md' },
            { kind: 'design', note: 'paper/main.md' },
          ])(request, tools);
        },
      ],
      omissions: [noOmissions],
    }),
  );
  await s.r.json('POST', `${s.url}/trace`, {}, 202);
  await until(
    async () => s.r.s.jobs.queue.status(),
    (q) => q.pausedUntil !== null,
    '한도',
  );
  await s.r.json('POST', '/api/jobs/resume', undefined, 200);
  const v = await until(s.view, (x) => x.trace?.state !== 'RUNNING', 'trace');
  expect(v.trace?.state).toBe('DONE');
  expect(v.counts).toMatchObject({ PROBLEM: 1, UNCHECKED: 0, OK: 31 });
  expect(asked).toHaveLength(1);
  const sentences = /<문장>([\s\S]*)<\/문장>/.exec(asked[0] ?? '')?.[1] ?? '';
  expect(sentences).toContain(lines[31] ?? '');
  expect(sentences).not.toContain(lines[0] ?? '');
  expect(asked[0]).toContain(`「${lines[0]}」 근거가 없다`);
});

test('문제로 정한 문장과 같은 수치를 쓰는 문장은 전에 통과했어도 같은 점검에서 다시 본다', async () => {
  const s = await setup({ 'paper/main.md': '결론에서 위반율은 0.12로 기준 0.24보다 낮다.\n\n응답 시간은 0.24 초이다.\n' });
  s.verify(['E1']);
  const good: Answer = { kind: 'result', evidence: ['E1'] };
  const asked: string[] = [];
  s.r.respond(
    roles({
      tracer: [
        check([good, good]),
        check([{ kind: 'result', ok: false, evidence: ['E1'], note: '반복 수가 없다', request: '반복 수를 적는다' }]),
        async (request, tools) => {
          asked.push(request.prompt);
          await check([{ kind: 'result', ok: false, evidence: ['E1'], note: '여기도 반복 수가 없다', request: '반복 수를 적는다' }])(
            request,
            tools,
          );
        },
      ],
      omissions: [noOmissions, noOmissions],
    }),
  );
  expect((await s.run('trace')).counts).toMatchObject({ OK: 2, PROBLEM: 0 });
  await s.push(
    'paper/main.md',
    '요약: 위반율이 0.24에서 0.12로 줄었다.\n\n결론에서 위반율은 0.12로 기준 0.24보다 낮다.\n\n응답 시간은 0.24 초이다.\n',
  );
  expect((await s.run('trace')).counts).toMatchObject({ OK: 1, PROBLEM: 2 });
  expect(asked).toHaveLength(1);
  const sentences = /<문장>([\s\S]*)<\/문장>/.exec(asked[0] ?? '')?.[1] ?? '';
  expect(sentences).toContain('결론에서 위반율은');
  expect(sentences).not.toContain('응답 시간은');
  expect(asked[0]).toContain('반복 수가 없다');
});

test('지난 점검에서 문제로 적은 문장은 그 까닭을 함께 주고, 까닭 없이 통과시키지 않는다', async () => {
  const s = await setup({ 'paper/main.md': '이 논문은 정책을 비교한다.\n' });
  const asked: string[] = [];
  const replies: string[] = [];
  s.r.respond(
    roles({
      tracer: [
        check([{ ok: false, note: '무엇과 비교했는지 없다', request: '비교 대상을 적는다' }]),
        async (request, tools) => {
          asked.push(request.prompt);
          await check([{}], replies)(request, tools);
          await check([{ note: '바로 앞 절에 비교 대상이 있다' }], replies)(request, tools);
        },
      ],
      omissions: [noOmissions, noOmissions],
    }),
  );
  expect((await s.run('trace')).counts.PROBLEM).toBe(1);
  expect((await s.run('trace')).counts).toMatchObject({ PROBLEM: 0, OK: 1 });
  expect(asked[0]).toContain('- 1. 무엇과 비교했는지 없다');
  expect(replies[0]).toContain('지난 점검에서 문제로 적은 문장입니다');
  expect(replies[1]).toContain('1개를 받았습니다');
});

test('지난 점검이 찾은 빠뜨린 내용은 다음 점검에 함께 주고, 답 없이 사라지지 않는다', async () => {
  const s = await setup({ 'paper/main.md': '이 논문은 정책을 비교한다.\n' });
  const o = (what: string) => ({ what, why: '결과의 뜻이 달라진다', where: '한계 절' });
  const asked: string[] = [];
  const replies: string[] = [];
  const file =
    (input: unknown): Turn =>
    async (request, tools) => {
      asked.push(request.prompt);
      replies.push(JSON.stringify(await tools.call('mcp__harness__file_omissions', input as Record<string, unknown>)));
    };
  s.r.respond(
    roles({
      tracer: [check([{}])],
      omissions: [
        file({ omissions: [o('버린 셀 두 개'), o('늘린 반복')], earlier: [] }),
        async (request, tools) => {
          await file({ omissions: [], earlier: [] })(request, tools);
          const earlier = [
            { n: 1, missing: false, reason: '한계 절이 적었다' },
            { n: 2, missing: true, reason: '원고에 없다' },
          ];
          await file({ omissions: [o('데이터 공백')], earlier })(request, tools);
        },
        file({ omissions: [], earlier: [1, 2].map((n) => ({ n, missing: true, reason: '원고에 없다' })) }),
      ],
    }),
  );
  const found = async () => (await s.run('trace')).trace?.result?.omissions.map((x) => x.what);
  expect(await found()).toEqual(['버린 셀 두 개', '늘린 반복']);
  expect(asked[0]).not.toContain('지난 점검이 찾은 것');
  expect(await found()).toEqual(['늘린 반복', '데이터 공백']);
  expect(replies[1]).toContain('답이 없는 번호: 1, 2');
  // 내린 것은 앞 점검의 기록에 남아 있어도 다시 묻지 않는다
  expect(await found()).toEqual(['늘린 반복', '데이터 공백']);
  expect(asked[3]).toContain('1. 늘린 반복');
  expect(asked[3]).not.toContain('버린 셀 두 개');
});
