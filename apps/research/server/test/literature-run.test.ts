import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import type { ComparisonsView, JobView, LiteratureRunView } from '../src/api/views.ts';
import { literatureRun } from '../src/db/schema.ts';
import { DownloadError } from '../src/reference/download.ts';
import { shellStatus } from '../src/shell/status.ts';
import { type HttpRig, httpRig } from './support/http.ts';

const AXES = ['지연 예측', '불확실성', '정책 제어'].map((name) => ({ name, description: `${name}을 다룬다` }));

const paper = (title: string, url: string, pdfUrl?: string) => ({
  title,
  authors: ['검색이 적은 이름'],
  year: 2020,
  url,
  ...(pdfUrl === undefined ? {} : { pdfUrl }),
  summary: `${title}의 초록 요약`,
  reason: '가장 가까운 연구',
  relevance: 5,
});

/** 서지 정보: arXiv 1 은 맞고, 2 는 다른 논문, DOI 는 PDF 가 없는 논문. */
const WORKS: Record<string, { title: string; pdfUrl: string | null }> = {
  '2401.00001': { title: 'Latency Prediction with Graphs: A Study', pdfUrl: 'https://arxiv.org/pdf/2401.00001' },
  '2401.00002': { title: 'An Entirely Different Paper', pdfUrl: 'https://arxiv.org/pdf/2401.00002' },
  '10.1145/1': { title: 'Autoscaling Under Failures', pdfUrl: null },
};

let rig: HttpRig;
let projectId: number;
beforeEach(async () => {
  rig = httpRig({
    lookup: async (a) => {
      const id = a.kind === 'arxiv' ? a.id : a.doi;
      const w = WORKS[id];
      if (w === undefined) {
        throw new InputError('없음');
      }
      return { ...w, authors: ['Real Author'], year: 2024, venue: 'arXiv', url: `https://real.example/${id}` };
    },
    download: async (url) => {
      if (url.includes('missing')) {
        throw new DownloadError('404');
      }
      return { bytes: tinyPdf([url]), fileName: 'paper.pdf', finalUrl: url };
    },
  });
  projectId = (await rig.project()).id;
});
afterEach(() => rig.close());

const view = async () => (await rig.json<{ run: LiteratureRunView | null }>('GET', `/api/projects/${projectId}/literature-run`)).run;
const start = () => rig.json<{ run: LiteratureRunView }>('POST', `/api/projects/${projectId}/literature-run`, undefined, 202);

async function until(states: readonly LiteratureRunView['state'][]): Promise<LiteratureRunView> {
  for (let i = 0; i < 400; i++) {
    const run = await view();
    if (run !== null && states.includes(run.state)) {
      return run;
    }
    await Bun.sleep(5);
  }
  throw new Error(`기다린 상태가 오지 않았다: ${JSON.stringify(await view())}`);
}

const idIn = (request: ClaudeRunRequest) => [...request.prompt.matchAll(/id (\d+)/g)].map((m) => Number(m[1]));

/** 프롬프트를 보고 그 단계의 도구를 부르는 가짜 Claude. */
function claude(
  papers: readonly ReturnType<typeof paper>[],
  seen: ClaudeRunRequest[] = [],
  onAnalyze?: () => Promise<void>,
  /** 주면 비교가 겹침 4 로 끝나 원문 검증이 이어지고, 검증은 이것을 기다린다. */
  onVerify?: () => Promise<void>,
) {
  return async (request: ClaudeRunRequest, tools: FakeTools) => {
    seen.push(request);
    if (request.prompt.includes('선행연구를 찾아')) {
      for (const p of papers) {
        await tools.call('mcp__research__add_candidate', p);
      }
    } else if (request.prompt.includes('내 연구와 참고 문헌을 비교하라')) {
      if (request.allowedTools?.includes('mcp__research__set_comparison_axes') && request.prompt.includes('set_comparison_axes 로')) {
        await tools.call('mcp__research__set_comparison_axes', { axes: AXES });
      }
      for (const referenceId of new Set(idIn(request))) {
        await tools.call('mcp__research__save_comparison', {
          referenceId,
          relation: 'SAME_PROBLEM',
          similarities: ['지연을 예측한다'],
          differences: ['불확실성을 쓰지 않는다'],
          opportunities: [],
          relevance: 4,
          overlap: onVerify === undefined ? 3 : 4,
          theme: '지연 예측',
          gist: '문제는 같고 불확실성은 다루지 않는다',
          evidence: [],
          coverage: AXES.map((a) => ({ axis: a.name, level: 'PARTIAL' })),
        });
      }
    } else if (request.prompt.includes('판단이 맞는지 검증하라')) {
      await onVerify?.();
      if (request.signal?.aborted === true) {
        return;
      }
      await tools.call('mcp__research__save_verification', { overlap: { overlap: 4, note: '맞다' }, items: [] });
    } else {
      await onAnalyze?.();
      const referenceId = rig.s.references.list(projectId).find((r) => r.status === 'ANALYZING')!.id;
      await tools.call('mcp__research__save_paper_analysis', {
        referenceId,
        title: `Paper ${referenceId}`,
        authors: ['Real Author'],
        year: 2024,
        venue: 'arXiv',
        problem: 'p',
        method: 'm',
        data: 'd',
        results: 'r',
        metrics: [],
        limitations: 'l',
        keywords: [],
        bibtex: '@article{x, title={x}}',
      });
    }
  };
}

const GOOD = paper('Latency Prediction with Graphs', 'https://arxiv.org/abs/2401.00001');
const WRONG = paper('Made Up Paper About Latency', 'https://arxiv.org/abs/2401.00002');
const NO_PDF = paper('Autoscaling Under Failures', 'https://dl.acm.org/doi/10.1145/1');
const UNKNOWN = paper('Unknown Page', 'https://blog.example/post', 'https://blog.example/missing.pdf');

test('찾기부터 비교까지: 확인한 논문만 서재에 넣고, PDF가 없으면 초록으로 비교한다', async () => {
  expect(await view()).toBeNull();
  const seen: ClaudeRunRequest[] = [];
  rig.respond(claude([GOOD, WRONG, NO_PDF, UNKNOWN], seen));
  expect((await start()).run.state).toBe('FINDING');
  expect((await rig.call('POST', `/api/projects/${projectId}/literature-run`)).status).toBe(409);

  const run = await until(['DONE', 'FAILED']);
  expect(run).toMatchObject({ state: 'DONE', found: 4, added: 2, held: 2, analyzed: 1, toAnalyze: 1, error: null });
  const refs = rig.s.references.list(projectId);
  expect(refs.map((r) => r.status).sort()).toEqual(['DONE', 'LINK_ONLY']);
  // 서지 정보는 검색이 적은 것이 아니라 확인한 것
  expect(refs.find((r) => r.status === 'LINK_ONLY')).toMatchObject({ authors: ['Real Author'], year: 2024 });
  // 확인하지 못한 둘은 후보로 남아 사람이 고른다
  const pending = rig.s.candidates.list(projectId).filter((c) => c.state === 'PENDING');
  expect(pending.map((c) => c.title).sort()).toEqual([WRONG.title, UNKNOWN.title].sort());

  const view2 = await rig.json<ComparisonsView>('GET', `/api/projects/${projectId}/comparisons`);
  expect(view2.items.map((i) => i.basis).sort()).toEqual(['ABSTRACT', 'FULL_TEXT']);
  expect(view2).toMatchObject({ axes: AXES, pending: 0, uncompared: [] });
  expect(seen.at(-1)?.prompt).toContain(`${NO_PDF.title}의 초록 요약`);

  // 논문 하나하나의 분석이 아니라 비교가 끝난 것만 알린다
  const jobs = await rig.json<JobView[]>('GET', `/api/projects/${projectId}/jobs`);
  expect(jobs.filter((j) => j.kind === 'ANALYZE').map((j) => j.quiet)).toEqual([true]);
  const ids = shellStatus(rig.s).notices.map((i) => i.id);
  expect(ids).toContain(`job-${jobs.find((j) => j.kind === 'COMPARE')?.id}`);
  expect(ids).not.toContain(`job-${jobs.find((j) => j.kind === 'ANALYZE')?.id}`);
});

test('다시 찾으면 새 문헌만 견주고, 비교 기준은 그대로 둔다', async () => {
  rig.respond(claude([GOOD]));
  await start();
  await until(['DONE']);
  const seen: ClaudeRunRequest[] = [];
  rig.respond(claude([GOOD, NO_PDF], seen));
  await start();
  expect(await until(['DONE'])).toMatchObject({ added: 1 });
  // 이미 서재에 넣은 것은 뺄 목록으로 싣는다
  expect(seen[0]?.prompt).toContain(`- ${GOOD.title}`);
  const compare = seen.at(-1)!.prompt;
  expect(compare).toContain('비교 기준은 이미 정해져 있다');
  expect(compare).toContain('<앞에서 비교한 문헌>');
  expect(new Set(idIn(seen.at(-1)!)).size).toBe(1);
  expect(rig.s.records.comparisons(projectId)).toHaveLength(2);
  expect(rig.s.projects.get(projectId).compareAxes).toEqual(AXES);
});

test('대기 중이던 후보를 다시 찾으면 서재에 넣고, 무시한 후보는 그대로 둔다', async () => {
  const a = rig.s.candidates.record(projectId, { ...GOOD, venue: null, pdfUrl: null }, null).row;
  const b = rig.s.candidates.record(projectId, { ...NO_PDF, venue: null, pdfUrl: null }, null).row;
  rig.s.candidates.dismiss(b.id);
  rig.respond(claude([GOOD, NO_PDF]));
  await start();
  expect(await until(['DONE'])).toMatchObject({ added: 1, held: 0 });
  expect(rig.s.candidates.get(a.id).state).toBe('ADDED');
  expect(rig.s.candidates.get(b.id).state).toBe('DISMISSED');
});

test('찾기가 아무것도 남기지 않고 실패하면 FAILED, 찾은 것이 없으면 DONE', async () => {
  rig.respond(() => {
    throw new Error('끊김');
  });
  await start();
  expect((await until(['FAILED'])).error).not.toBeNull();
  rig.respond(claude([]));
  await start();
  expect(await until(['DONE'])).toMatchObject({ found: 0, added: 0 });
});

test('중단: 도는 분석을 멈추고 비교로 넘어가지 않는다. 넣은 문헌은 남는다', async () => {
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  rig.respond(claude([GOOD], [], () => gate));
  await start();
  await until(['ANALYZING']);
  const { run } = await rig.json<{ run: LiteratureRunView }>('POST', `/api/projects/${projectId}/literature-run/stop`);
  expect(run.state).toBe('STOPPED');
  release();
  await rig.idle();
  expect((await view())?.state).toBe('STOPPED');
  expect(rig.s.references.list(projectId)).toHaveLength(1);
  expect(rig.s.jobs.list(projectId).some((j) => j.kind === 'COMPARE')).toBe(false);
});

test('비교 뒤 원문 검증까지 마쳐야 끝난다. 검증하는 중에 중단하면 비교 기록은 「확인 전」으로 남는다', async () => {
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  rig.respond(claude([GOOD], [], undefined, () => gate));
  await start();
  await until(['VERIFYING']);
  const { run } = await rig.json<{ run: LiteratureRunView }>('POST', `/api/projects/${projectId}/literature-run/stop`);
  expect(run.state).toBe('STOPPED');
  release();
  await rig.idle();
  const items = async () => (await rig.json<ComparisonsView>('GET', `/api/projects/${projectId}/comparisons`)).items;
  expect((await items())[0]?.overlapCheck?.state).toBe('PENDING');

  rig.s.references.remove(rig.s.references.list(projectId)[0]!.id);
  rig.respond(claude([paper('Latency Prediction with Graphs', 'https://arxiv.org/abs/2401.00001v2')], [], undefined, async () => {}));
  await start();
  await until(['DONE']);
  expect((await items()).every((i) => i.overlapCheck?.state === 'CONFIRMED')).toBe(true);
});

test('재시작: 추가하다 끊긴 것을 이어 비교까지 간다', async () => {
  rig.respond(claude([]));
  const searchJobId = 999;
  rig.s.candidates.record(projectId, { ...GOOD, venue: null, pdfUrl: null }, searchJobId);
  rig.db.insert(literatureRun).values({ projectId, state: 'ADDING', searchJobId }).run();
  rig.s.literature.resume();
  expect(await until(['DONE', 'FAILED'])).toMatchObject({ state: 'DONE', found: 1, added: 1, analyzed: 1 });
  expect(rig.s.records.comparisons(projectId)).toHaveLength(1);
});
