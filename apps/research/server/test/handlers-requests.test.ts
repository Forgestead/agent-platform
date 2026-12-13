import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { allowedTools, KINDS } from '../src/jobs/kinds.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { type JobRig, jobRig } from './support/jobs.ts';

let f: Fixture;
let rig: JobRig;
beforeEach(() => {
  f = fixture();
  rig = jobRig(f);
});
afterEach(async () => {
  await rig.jobs.close();
  f.cleanup();
});

const plan = { title: 'Squares', hypothesis: 'h', steps: ['s'], commands: ['python3 x.py'], metrics: ['sum'], estimatedMinutes: 1 };

test('8종을 접수하면 표의 요청(작업 폴더, 허용 목록, 권한, 모델, 덧붙임)으로 실행기를 부른다', async () => {
  const p = f.project('연구');
  const ref = rig.s.references.addPdf(p.id, 'paper.pdf', tinyPdf(['x']));
  rig.respond(
    () => ({ text: 'overview' }),
    async (_req, tools) => {
      await tools.call('mcp__research__save_paper_analysis', {
        referenceId: ref.id, title: 'T', authors: ['A B'], problem: 'p', method: 'm', data: 'd', results: 'r', metrics: [], limitations: 'l', keywords: ['k'], bibtex: '@misc{x, title={T}}',
      });
    },
    () => ({}),
    () => ({}),
    () => ({ sessionId: 'CHAT-1' }),
    async (_req, tools) => {
      await tools.call('mcp__research__propose_experiment', plan);
      return { sessionId: 'EXP-1' };
    },
    async (_req, tools) => {
      const [exp] = rig.s.experiments.list(p.id);
      await tools.call('mcp__research__record_experiment_result', { experimentId: exp!.id, status: 'SUCCESS', metrics: [{ name: 'sum', value: 385 }], artifacts: [], conclusion: 'ok' });
      return { sessionId: 'EXP-1' };
    },
    () => ({}),
  );
  rig.jobs.overview(p.id);
  rig.jobs.analyze(ref);
  await rig.idle();
  rig.jobs.compare(p.id);
  rig.jobs.search(p.id, ['long context', ' rag ', 'rag']);
  rig.jobs.chat(p.id, '요약해 줘');
  rig.jobs.plan(p.id, '제곱합 실험');
  await rig.idle();
  const [exp] = rig.s.experiments.list(p.id);
  rig.jobs.approve(exp!.id);
  await rig.idle();
  rig.jobs.status(p.id);
  await rig.idle();

  const kinds = ['OVERVIEW', 'ANALYZE', 'COMPARE', 'SEARCH', 'CHAT', 'EXP_PLAN', 'EXP_RUN', 'STATUS'] as const;
  expect(rig.requests.length).toBe(8);
  rig.requests.forEach((req, i) => {
    const kind = kinds[i]!;
    expect(req.cwd).toBe(p.root);
    expect(req.allowedTools).toEqual(allowedTools(KINDS[kind]));
    expect(req.permissionMode).toBe(KINDS[kind].permissionMode);
    expect(req.timeoutMs).toBe(KINDS[kind].timeoutMs);
    expect(req.model).toBe('haiku');
    expect(req.effort).toBeNull();
    expect(req.appendSystemPrompt).toContain('긴 글 대신 기록 도구');
    expect(req.signal).toBeDefined();
    expect(req.onActivity).toBeDefined();
  });
  expect(rig.requests[1]?.prompt).toContain(`참고 문헌 id ${ref.id}(\`references/paper.pdf\`)`);
  expect(rig.requests[2]?.prompt).toContain(`id ${ref.id}, \`paper\``);
  expect(rig.requests[3]?.prompt).toContain('키워드: long context, rag');
  expect(rig.requests[4]?.prompt).toBe('요약해 줘');
  expect(rig.requests[5]?.prompt).toContain('실험 아이디어: 제곱합 실험');
  expect(rig.requests[6]?.prompt).toContain(`실험 id ${exp!.id}`);
  expect(rig.requests[6]?.prompt).toContain('experiments/001-squares/');
  expect(rig.requests[6]?.sandbox?.network?.allowedDomains).toContain('pypi.org');
  // 실행만 그 실행의 짧은 임시 폴더를 받고, 끝나면 지운다
  const runTemp = rig.requests[6]?.extraEnv?.CLAUDE_CODE_TMPDIR ?? '';
  expect(runTemp).toMatch(/\/tmp\/ra-[^/]+$/);
  expect(existsSync(runTemp)).toBe(false);
  expect(rig.requests.filter((r) => r.extraEnv !== undefined).length).toBe(1);
  expect(rig.requests[7]?.prompt).toContain('연구 현황을 정리하라');
  // 덧붙임은 그 시점의 기록을 담는다(분석 뒤 비교 작업은 분석함으로 본다)
  expect(rig.requests[2]?.appendSystemPrompt).toContain(': 분석함');
  expect(rig.jobs.list(p.id).every((j) => j.status === 'DONE')).toBe(true);
  expect(rig.s.experiments.get(exp!.id).status).toBe('DONE');
});

test('설정한 생각 수준(RESEARCH_AGENT_EFFORT)을 실행기 요청에 싣는다', async () => {
  await rig.jobs.close();
  rig = jobRig(f, { effort: 'low' });
  const p = f.project();
  rig.respond(() => ({}));
  rig.jobs.status(p.id);
  await rig.idle();
  expect(rig.requests.map((r) => r.effort)).toEqual(['low']);
});

test('작업은 그 작업의 맞춤 도구만 쓴다: 다른 기록 도구는 권한에서 막힌다', async () => {
  const p = f.project();
  const outcomes: boolean[] = [];
  rig.respond(async (_req, tools) => {
    outcomes.push((await tools.call('mcp__research__add_todo', { text: '할 일' })).allowed);
    outcomes.push((await tools.call('mcp__research__add_candidate', { title: 't', authors: [], url: 'https://x.org', summary: 's', reason: 'r', relevance: 3 })).allowed);
  });
  rig.jobs.status(p.id);
  await rig.idle();
  expect(outcomes).toEqual([true, false]);
  expect(rig.s.candidates.list(p.id)).toEqual([]);
});

test('프로젝트 허용 도메인을 EXP_RUN 샌드박스에 넘긴다', async () => {
  const p = f.project();
  f.projects.setAllowedDomains(p.id, ['example.org']);
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__propose_experiment', plan);
  });
  rig.jobs.plan(p.id, 'x');
  await rig.idle();
  rig.jobs.approve(rig.s.experiments.list(p.id)[0]!.id);
  await rig.idle();
  expect(rig.requests[1]?.sandbox?.network?.allowedDomains).toEqual(['example.org']);
});

test('입력 검사: 빈 키워드, 빈 메시지, 빈 아이디어, 분석한 문헌 없는 비교, 링크만 분석은 접수하지 않는다', () => {
  const p = f.project();
  expect(() => rig.jobs.search(p.id, [' ', ''])).toThrow('키워드');
  expect(() => rig.jobs.chat(p.id, '  ')).toThrow('메시지');
  expect(() => rig.jobs.plan(p.id, '')).toThrow('아이디어');
  expect(() => rig.jobs.compare(p.id)).toThrow('분석을 마친 참고 문헌이 없습니다');
  const link = rig.s.references.addLinkOnly(p.id, { title: 'L' }, '링크만');
  expect(() => rig.jobs.analyze(link)).toThrow('링크만');
  expect(rig.jobs.list(p.id)).toEqual([]);
});

test('같은 참고 문헌의 분석이 줄에 있으면 다시 넣지 않는다', async () => {
  const p = f.project();
  const ref = rig.s.references.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  rig.respond(() => new Promise((resolve) => setTimeout(() => resolve({}), 20)));
  const a = rig.jobs.analyze(ref);
  const b = rig.jobs.analyze(ref);
  expect(b.id).toBe(a.id);
  await rig.idle();
});
