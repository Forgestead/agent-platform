import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';

import type { SetupView } from '../src/api/setup.ts';
import { sh } from '../src/harness/git.ts';
import { shellStatus } from '../src/shell/status.ts';
import { type HttpRig, httpRig } from './support/http.ts';
import { DRAFT, PROPOSAL } from './support/setup.ts';
import { FakeHost } from './support/study.ts';

setDefaultTimeout(60_000);

let rig: HttpRig;
let host: FakeHost;
beforeEach(() => {
  host = new FakeHost();
  rig = httpRig({ harness: { gitHost: host } });
});
afterEach(() => rig.close());

const CLAIM = PROPOSAL.candidates[0]!.claim;
const BRIEF = { topic: '캐시 크기와 지연', venue: '학회' };

type Call = (method: string, path?: string, body?: unknown, status?: number) => Promise<SetupView>;

type Turn = Parameters<HttpRig['respond']>[0];
const OBJECTIONS = [1, 2].map((no) => ({ no, weakness: `약한 점 ${no}`, check: '확인할 것' }));
const object: Turn = async (_r, tools) => {
  await tools.call('mcp__harness__file_objections', { notes: OBJECTIONS });
};

/** 후보와 초안의 대답은 차례로, 반대 검토의 대답은 따로 쓴다(반대 검토는 뒤에서 이어 돈다). */
function respond(turns: Turn[], critic: Turn[] = []): void {
  const left = [...turns];
  const reviews = [...critic];
  rig.respond((r, tools) =>
    (((r.allowedTools ?? []).includes('mcp__harness__file_objections') ? (reviews.shift() ?? object) : left.shift()) ?? (() => ({})))(
      r,
      tools,
    ),
  );
}

async function started(): Promise<{ id: number; root: string; call: Call }> {
  const root = rig.folder('cache');
  mkdirSync(join(root, 'results'), { recursive: true });
  writeFileSync(join(root, 'results', 'latency.csv'), 'p99\n1\n');
  const { project } = await rig.json<{ project: { id: number; root: string } }>('POST', '/api/projects', { path: root, setup: true }, 201);
  const call: Call = async (method, path = '', body, status = 200) =>
    (await rig.json<{ setup: SetupView }>(method, `/api/projects/${project.id}/setup${path}`, body, status)).setup;
  return { ...project, call };
}

test('주제에서 주장 후보, 고르기, 초안, 만들기까지. 고르기 전에는 다음 단계를 받지 않는다', async () => {
  const p = await started();
  expect((await p.call('GET')).step).toBe('BRIEF');
  await p.call('POST', '/draft', {}, 409);
  await p.call('PUT', '/brief', { topic: ' ' }, 400);

  respond([
    async (_r, tools) => {
      await tools.call('mcp__research__propose_claims', PROPOSAL);
      return { sessionId: 'SETUP-1' };
    },
    async (req, tools) => {
      // 후보를 만든 세션을 이어 쓰고, 고른 주장을 그대로 받는다
      expect(req.resumeSessionId).toBe('SETUP-1');
      expect(req.prompt).toContain('내가 고친 주장 문장이다.');
      await tools.call('mcp__research__save_direction', DRAFT);
      return { sessionId: 'SETUP-1' };
    },
  ]);
  await p.call('PUT', '/brief', BRIEF, 202);
  await rig.idle();
  let v = await p.call('GET');
  expect(v).toMatchObject({ step: 'CLAIM', claim: null, error: null, jobId: null });
  expect(v.proposal?.candidates.length).toBe(2);
  await p.call('POST', '/draft', {}, 409);
  await p.call('POST', '/build', {}, 409);
  expect(existsSync(join(p.root, 'governance'))).toBe(false);
  // 사람이 고를 차례로 통합 화면에 보인다
  expect(shellStatus(rig.s).turns.map((t) => [t.title, t.href])).toEqual([['핵심 주장 선택', `/start?project=${p.id}`]]);

  await p.call('PUT', '/claim', { claim: '짧다' }, 400);
  await p.call('PUT', '/claim', { claim: '내가 고친 주장 문장이다.' }, 202);
  await rig.idle();
  v = await p.call('GET');
  expect(v).toMatchObject({ step: 'DOCS', claim: '내가 고친 주장 문장이다.' });
  expect(v.files.map((f) => f.path)).toContain('governance/charter.md');
  expect(v.draft?.resultPaths).toEqual(['results/']);

  for (const cmd of [
    ['init', '-q', '-b', 'main'],
    ['config', 'user.name', 'Tester'],
    ['config', 'user.email', 'tester@example.invalid'],
    ['config', 'commit.gpgsign', 'false'],
  ]) {
    await sh(['git', ...cmd], p.root);
  }
  v = await p.call('POST', '/build', {});
  // 연구 결과 파일은 사람이 커밋한다(그래야 에이전트가 본다)
  expect(v).toMatchObject({ step: 'DONE', publish: { remote: null, pushed: false, uncommitted: 1 } });
  expect(rig.s.projects.get(p.id)).toMatchObject({ stage: 'HYPOTHESIS', question: DRAFT.question });
  expect(rig.s.harness.status(p.id).governance).toBe(true);
  await p.call('PUT', '/brief', BRIEF, 409);
  await p.call('DELETE', '', undefined, 409);

  await p.call('POST', '/publish', { name: '../x y' }, 400);
  await p.call('POST', '/publish', { name: 'cache-study' });
  expect(host.repos).toEqual(['cache-study']);
});

test('작업이 도는 동안에는 다른 요청을 받지 않고, 중지하거나 기록 없이 끝나면 이유를 남기고 다시 할 수 있다', async () => {
  const p = await started();
  let release = () => {};
  respond([
    () => new Promise<void>((r) => (release = r)),
    () => ({ text: '기록 없이' }),
    async (req, tools) => {
      expect(req.prompt).toContain('학회에 낸다');
      await tools.call('mcp__research__propose_claims', PROPOSAL);
    },
  ]);
  const v = await p.call('PUT', '/brief', BRIEF, 202);
  expect(v.jobId).not.toBeNull();
  await p.call('POST', '/claims', {}, 409);
  await p.call('DELETE', '', undefined, 409);
  await rig.json('POST', `/api/jobs/${v.jobId}/abort`);
  release();
  await rig.idle();
  expect((await p.call('GET')).error).toContain('중단');
  await p.call('POST', '/claims', {}, 202);
  await rig.idle();
  expect((await p.call('GET')).error).toContain('결과를 남기지 않고');
  await p.call('POST', '/claims', { feedback: '학회에 낸다' }, 202);
  await rig.idle();
  expect(await p.call('GET')).toMatchObject({ step: 'CLAIM', error: null });
  // 후보가 있으면 의견 없이 다시 만들지 않는다
  await p.call('POST', '/claims', {}, 400);
});

test('후보와 초안의 약한 점을 만들지 않은 세션이 찾는다. 추천은 알려 주지 않고, 실패하면 다시 할 수 있다', async () => {
  const p = await started();
  const seen: string[] = [];
  const replies: string[] = [];
  const watch: Turn = async (r, tools) => {
    expect(r.resumeSessionId ?? null).toBeNull();
    seen.push(`${r.appendSystemPrompt}${r.prompt}`);
    const send = async (notes: object[]) => replies.push(JSON.stringify(await tools.call('mcp__harness__file_objections', { notes })));
    await send(OBJECTIONS.slice(0, 1));
    await send(OBJECTIONS);
  };
  respond(
    [
      async (_r, tools) => {
        await tools.call('mcp__research__propose_claims', PROPOSAL);
      },
      async (_r, tools) => {
        await tools.call('mcp__research__save_direction', DRAFT);
      },
    ],
    [watch, () => {}, watch],
  );
  await p.call('PUT', '/brief', BRIEF, 202);
  await rig.idle();
  let v = await p.call('GET');
  expect(v.review).toMatchObject({ state: 'DONE', notes: OBJECTIONS });
  expect(replies[0]).toContain('번호마다 하나씩');
  expect(seen[0]).toContain(CLAIM);
  expect(seen[0]).not.toContain(PROPOSAL.reason);
  await p.call('PUT', '/claim', { claim: CLAIM }, 202);
  await rig.idle();
  v = await p.call('GET');
  expect(v).toMatchObject({ step: 'DOCS', error: null, review: { state: 'FAILED', notes: [] } });
  await p.call('POST', '/review', {}, 202);
  await rig.idle();
  expect((await p.call('GET')).review?.state).toBe('DONE');
  expect(seen[1]).toContain('10% 이상 줄면 지지');
  // 주장을 다시 고르면 초안의 검토를 후보의 것으로 보이지 않는다
  expect((await p.call('DELETE', '/claim')).review).toBeNull();
});

test('없는 파일을 실측 증거로 적거나 판정 기준이 빠진 초안은 도구가 이유를 돌려준다', async () => {
  const p = await started();
  const s = rig.s.setup;
  s.setBrief(p.id, BRIEF);
  const ghost = structuredClone(PROPOSAL);
  ghost.candidates[0]!.evidence[0]!.source = 'results/none.csv';
  expect(() => s.saveProposal(p.id, ghost, 1)).toThrow('results/none.csv');
  expect(() => s.saveProposal(p.id, { ...PROPOSAL, recommended: 2 }, 1)).toThrow('recommended');
  expect(() => s.saveDraft(p.id, DRAFT, 1)).toThrow('고르지 않았습니다');
  s.saveProposal(p.id, PROPOSAL, 1);
  s.choose(p.id, CLAIM);
  expect(() => s.saveDraft(p.id, { ...DRAFT, criteria: DRAFT.criteria.slice(0, 1) }, 1)).toThrow('하위 주장 2');
  expect(() => s.saveDraft(p.id, { ...DRAFT, evidence: [{ ...DRAFT.evidence[0]!, files: [] }] }, 1)).toThrow('근거 파일');
  expect(() => s.saveDraft(p.id, { ...DRAFT, scope: [{ ...DRAFT.scope[0]!, claims: [] }] }, 1)).toThrow('후속');
  for (const bad of ['.', '../밖', 'governance/', '/etc']) {
    expect(() => s.saveDraft(p.id, { ...DRAFT, resultPaths: [bad] }, 1), bad).toThrow('하위 폴더');
  }
  // 아직 없는 폴더를 `/` 없이 적어도 폴더로 둔다(아니면 훅이 그 안의 원시 결과를 지키지 않는다)
  s.saveDraft(p.id, { ...DRAFT, resultPaths: ['runs'], paperPaths: ['main.tex'] }, 1);
  expect(s.get(p.id).draft).toMatchObject({ resultPaths: ['runs/'], paperPaths: ['main.tex'] });
  s.saveDraft(p.id, DRAFT, 1);
  // 주장을 다시 고르면 초안을 버린다
  expect(s.unchoose(p.id)).toMatchObject({ claim: null, draft: null });
});

test('새 연구는 없는 폴더를 만들어 등록한다. 기준 문서가 이미 있으면 등록하지 않는다', async () => {
  const parent = rig.folder('works');
  const path = join(parent, 'new-study');
  await rig.json('POST', '/api/projects', { path: join(parent, 'a', 'b'), setup: true }, 400);
  await rig.json('POST', '/api/projects', { path }, 400);
  await rig.json('POST', '/api/projects', { path, setup: true }, 201);
  expect(existsSync(path)).toBe(true);

  const old = rig.folder('old');
  mkdirSync(join(old, 'governance'));
  writeFileSync(join(old, 'governance', 'charter.md'), '# x\n');
  await rig.json('POST', '/api/projects', { path: old, setup: true }, 409);
  expect((await rig.json<unknown[]>('GET', '/api/projects')).length).toBe(1);
});
