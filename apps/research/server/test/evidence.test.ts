import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import type { ClaimCheckView, ComparisonsView, ExperimentView, JobView } from '../src/api/views.ts';
import { comparison, reference } from '../src/db/schema.ts';
import { lookupPapers } from '../src/reference/paper-lookup.ts';
import { type HttpRig, httpRig } from './support/http.ts';
import type { Respond } from './support/jobs.ts';

const AXES = ['지연 예측', '불확실성', '정책 제어'].map((name) => ({ name, description: name }));
const QUOTE = 'We remove the predictor, the verifier and the gate at once.';

let rig: HttpRig;
let p: { readonly id: number; readonly root: string };
let refId: number;
beforeEach(async () => {
  rig = httpRig();
  p = await rig.project();
  refId = addPaper('a');
  rig.s.records.saveAxes(p.id, AXES);
});
afterEach(() => rig.close());

function addPaper(name: string): number {
  const ref = rig.s.references.addPdf(p.id, `${name}.pdf`, tinyPdf([name]));
  rig.s.references.saveAnalysis(p.id, {
    referenceId: ref.id,
    title: `Paper ${name}`,
    authors: ['A Kim'],
    year: 2025,
    venue: null,
    problem: '안전한 복구',
    method: 'm',
    data: 'd',
    results: 'r',
    metrics: [],
    limitations: 'l',
    keywords: [],
    bibtex: '@article{x, title={x}}',
  });
  return ref.id;
}

function charter(): void {
  mkdirSync(join(p.root, 'governance'), { recursive: true });
  writeFileSync(
    join(p.root, 'governance/charter.md'),
    '# 핵심 주장\n\n## CC 핵심 주장\n- 위상: 핵심\n\n## H1 불확실성이 위험을 줄인다\n- 위상: 하위\n\n## H9 옛 주장\n- 상태: 폐지\n',
  );
}

const compared = (over: Record<string, unknown> = {}) => ({
  referenceId: refId,
  relation: 'COMPETING',
  similarities: [],
  differences: [],
  opportunities: [],
  relevance: 5,
  overlap: 4,
  theme: '복구',
  gist: '안전한 복구를 다룬다',
  evidence: [{ stance: 'SUPPORTS', claim: 'H1', point: '불확실성만으로 위험이 준다', quote: QUOTE, page: 7 }],
  coverage: AXES.map((a) => ({ axis: a.name, level: 'PARTIAL' })),
  ...over,
});
const differs = {
  overlap: { overlap: 3, note: '문제만 같다' },
  items: [{ id: 'E1', verdict: 'DIFFERS', quote: QUOTE, page: 7, correction: '세 요소를 함께 뺀 결과다', stance: 'NONE', claim: 'H1' }],
};

/** 프롬프트를 보고 비교와 검증의 도구를 부르는 가짜 Claude. */
function claude(seen: ClaudeRunRequest[], verification: Record<string, unknown> | null = differs): Respond {
  return async (request, tools) => {
    seen.push(request);
    if (request.prompt.includes('내 연구와 참고 문헌을 비교하라')) {
      await tools.call('mcp__research__save_comparison', compared());
    } else if (verification !== null) {
      await tools.call('mcp__research__save_verification', verification);
    }
  };
}
const comps = () => rig.json<ComparisonsView>('GET', `/api/projects/${p.id}/comparisons`);
const compare = async () => {
  await rig.json('POST', `/api/projects/${p.id}/jobs/compare`, { onlyNew: true }, 202);
  await rig.idle();
};
/** 줄 세운 검증을 이 결과로 끝낸다. */
const verify = async (items: Record<string, unknown>[]) => {
  rig.respond(claude([], { overlap: { overlap: 4, note: '같다' }, items }));
  await verifyAll();
  await rig.idle();
};
const verifyAll = () => rig.call('POST', `/api/projects/${p.id}/jobs/verify`);

test('비교가 끝나면 다른 세션이 원문만 보고 검증하고, 처음 판단과 고친 해석이 함께 남는다', async () => {
  charter();
  const seen: ClaudeRunRequest[] = [];
  rig.respond(claude(seen));
  await compare();
  expect(seen).toHaveLength(2);
  expect(seen[0]?.prompt).toContain('H1: 불확실성이 위험을 줄인다');
  expect(seen[0]?.prompt).not.toContain('H9');
  const verify = seen[1]!;
  expect(verify).toMatchObject({ model: 'opus', resumeSessionId: null });
  expect(verify.prompt).toContain(QUOTE);
  // 처음 매긴 겹침 정도는 알려 주지 않는다
  expect(verify.prompt).toContain('직접 매긴다');
  expect(verify.prompt).not.toContain('4/5');

  const [item] = (await comps()).items;
  expect(item).toMatchObject({ overlap: 3, overlapCheck: { state: 'DIFFERS', original: 4, note: '문제만 같다' }, backs: false });
  expect(item?.evidence[0]).toMatchObject({
    point: '불확실성만으로 위험이 준다',
    correction: '세 요소를 함께 뺀 결과다',
    state: 'DIFFERS',
  });

  // 원문도 판단도 그대로면 다시 검증하지 않는다. 다시 비교해 같은 판단이 나와도 같다
  expect((await comps()).toVerify).toBe(0);
  expect((await verifyAll()).status).toBe(400);
  rig.s.records.saveComparison(p.id, compared() as never);
  expect((await comps()).toVerify).toBe(0);
  // PDF 가 바뀌면 다시 본다
  utimesSync(join(p.root, 'references/a.pdf'), new Date(1), new Date(1));
  const changed = await comps();
  expect(changed.toVerify).toBe(1);
  expect(changed.items[0]).toMatchObject({ overlap: 4, overlapCheck: { state: 'PENDING' } });
});

test('겹침이 낮아도 뒷받침과 어긋남은 검증하고, 낮은 겹침에 판단도 없으면 검증하지 않는다', () => {
  rig.s.records.saveComparison(p.id, compared({ overlap: 2, evidence: [] }) as never);
  expect(rig.s.jobs.verifyTargets(p.id)).toEqual([]);
  rig.s.records.saveComparison(p.id, compared({ overlap: 2 }) as never);
  expect(rig.s.jobs.verifyTargets(p.id).map((r) => r.id)).toEqual([refId]);
});

test('0.22.0 전 기록도 그대로 검증하고, 비어 있던 주장과 원문 문장을 채운다', async () => {
  charter();
  rig.s.records.saveComparison(p.id, compared() as never);
  rig.db
    .update(comparison)
    .set({ evidence: null, supports: ['옛 해석'] })
    .where(eq(comparison.referenceId, refId))
    .run();
  const seen: ClaudeRunRequest[] = [];
  rig.respond(
    claude(seen, {
      overlap: { overlap: 4, note: '같다' },
      items: [{ id: 'E1', verdict: 'CONFIRMED', quote: QUOTE, page: 3, claim: 'H1' }],
    }),
  );
  expect((await verifyAll()).status).toBe(202);
  await rig.idle();
  const again = await comps();
  // 검증해도 옛 기록에 없던 어긋남과 겹침은 채워지지 않아 다시 비교할 대상으로 남는다
  expect(again.pending).toBe(1);
  const [item] = again.items;
  expect(item?.evidence[0]).toMatchObject({ point: '옛 해석', claim: 'H1', quote: QUOTE, page: 3, state: 'CONFIRMED' });
  expect(item).toMatchObject({ backs: true, overlapCheck: { state: 'CONFIRMED' } });
});

test('기록 없이 끝난 검증은 실패로 남고 판단은 「확인 전」이다. 빠진 판단이나 이유 없는 「다름」은 받지 않는다', async () => {
  rig.s.records.saveComparison(p.id, compared() as never);
  const errors: string[] = [];
  rig.respond(async (_r, tools) => {
    for (const bad of [
      { ...differs, items: [] },
      { ...differs, items: [{ id: 'E1', verdict: 'DIFFERS', quote: QUOTE, page: 1 }] },
      { ...differs, items: [{ ...differs.items[0], stance: undefined }] },
      { items: differs.items },
    ]) {
      errors.push(JSON.stringify(await tools.call('mcp__research__save_verification', bad)));
    }
  });
  await verifyAll();
  await rig.idle();
  expect(errors[0]).toContain('E1');
  expect(errors[1]).toContain('correction');
  expect(errors[2]).toContain('stance');
  expect(errors[3]).toContain('겹침 정도');
  const [job] = await rig.json<JobView[]>('GET', `/api/projects/${p.id}/jobs?kind=VERIFY`);
  expect(job).toMatchObject({ status: 'FAILED', quiet: true, referenceId: refId });
  expect((await comps()).items[0]?.evidence[0]?.state).toBe('PENDING');
});

test('검증하는 동안 비교가 바뀌면 옛 판단의 검증을 붙이지 않는다', async () => {
  rig.s.records.saveComparison(p.id, compared() as never);
  let answer = '';
  rig.respond(async (_r, tools) => {
    await Bun.sleep(2);
    rig.s.records.saveComparison(p.id, compared({ evidence: [{ ...compared().evidence[0], point: '새 판단' }] }) as never);
    answer = JSON.stringify(await tools.call('mcp__research__save_verification', differs));
  });
  await verifyAll();
  await rig.idle();
  expect(answer).toContain('비교가 바뀌었습니다');
  expect((await comps()).items[0]?.evidence[0]).toMatchObject({ point: '새 판단', state: 'PENDING' });
});

test('save_comparison: PDF가 있으면 원문 문장과 쪽을, 기준 문서가 있으면 그 주장 ID를 요구한다', async () => {
  charter();
  const out: string[] = [];
  rig.respond(async (_r, tools) => {
    const [e] = compared().evidence;
    for (const evidence of [[{ ...e, quote: undefined }], [{ ...e, claim: 'H7' }], [{ ...e, claim: 'H9' }]]) {
      out.push(JSON.stringify(await tools.call('mcp__research__save_comparison', compared({ evidence }))));
    }
  });
  await compare();
  expect(out[0]).toContain('quote');
  expect(out[1]).toContain('있는 것: CC, H1');
  expect(out[2]).toContain('기준 문서에 없는 주장');
  expect(rig.s.records.comparisons(p.id)).toEqual([]);
});

test('find_papers: 대화와 연구팀이 같은 기록을 읽고, 확인 상태와 원문 문장이 함께 나온다. 남긴 기록으로 세지 않는다', async () => {
  charter();
  const other = addPaper('b');
  rig.respond(claude([]));
  await compare();
  const texts: string[] = [];
  rig.respond(async (request, tools) => {
    expect(request.appendSystemPrompt).toContain('「확인됨」만 근거로 쓴다');
    for (const q of [{ claim: 'h1' }, { query: '없는낱말' }, { referenceId: other }]) {
      texts.push(JSON.stringify(await tools.call('mcp__research__find_papers', q)));
    }
  });
  const turn = await rig.json<{ jobId: number }>('POST', `/api/projects/${p.id}/chat`, { message: '방향이 맞아?', mode: 'WEB' }, 202);
  await rig.idle();
  expect(texts[0]).toContain('[해석이 다름] H1 뒷받침 → 근거 아님: 세 요소를 함께 뺀 결과다');
  expect(texts[0]).toContain('원문 7쪽');
  expect(texts[0]).toContain('서재 2편 가운데 비교를 마친 것은 1편');
  expect(texts[1]).toContain('이어진 주장: H1');
  expect(texts[2]).toContain('아직 내 연구와 비교하지 않았다');
  expect(rig.s.jobs.records(turn.jobId)).toEqual({});

  let manager = '';
  const said = (raw: string) => (JSON.parse(raw) as { result: { content: { text: string }[] } }).result.content[0]?.text;
  rig.respond(async (request, tools) => {
    expect(request.allowedTools).toContain('mcp__harness__find_papers');
    manager = JSON.stringify(await tools.call('mcp__harness__find_papers', { claim: 'H1' }));
  });
  await rig.json('POST', `/api/projects/${p.id}/harness/messages`, { text: 'H1 을 어떻게 할까' }, 201);
  await rig.idle();
  expect(said(manager)).toBe(said(texts[0]!));
});

test('실험 계획은 참고한 논문을 남기고, 연구 저장소에 올라가는 plan.md 에는 적지 않는다', async () => {
  rig.respond(async (request, tools) => {
    expect(request.prompt).toContain('find_papers');
    await tools.call('mcp__research__propose_experiment', {
      title: 'Squares',
      hypothesis: 'h',
      steps: ['s'],
      commands: [],
      metrics: [],
      estimatedMinutes: 1,
      papers: [{ referenceId: refId, reason: '같은 설정' }],
    });
  });
  await rig.json('POST', `/api/projects/${p.id}/experiments`, { idea: '제곱합' }, 202);
  await rig.idle();
  const [exp] = await rig.json<ExperimentView[]>('GET', `/api/projects/${p.id}/experiments`);
  expect(exp?.papers).toEqual([{ referenceId: refId, title: 'Paper a', reason: '같은 설정' }]);
  expect(await Bun.file(join(p.root, exp!.dir, 'plan.md')).text()).not.toContain('Paper a');
});

test('방향 점검: 주장마다 센 수와 제안을 보이고, 제안은 실험이나 연구팀을 스스로 시작하지 않는다', async () => {
  charter();
  const url = `/api/projects/${p.id}/claim-check`;
  const run = `/api/projects/${p.id}/jobs/claim-check`;
  expect((await rig.call('POST', run)).status).toBe(400);
  rig.s.records.saveComparison(
    p.id,
    compared({
      evidence: [
        { stance: 'SUPPORTS', claim: 'H1', point: 'a', quote: QUOTE, page: 1 },
        { stance: 'SUPPORTS', claim: 'H1', point: 'b', quote: QUOTE, page: 2 },
        { stance: 'CONTRADICTS', claim: 'H1', point: 'c', quote: QUOTE, page: 3 },
      ],
    }) as never,
  );
  await verify([
    { id: 'E1', verdict: 'CONFIRMED', quote: QUOTE, page: 1 },
    { id: 'E2', verdict: 'DIFFERS', quote: QUOTE, page: 2, correction: '오히려 늘었다', stance: 'CONTRADICTS' },
    { id: 'E3', verdict: 'DIFFERS', quote: QUOTE, page: 3, correction: '다른 조건이다', stance: 'NONE' },
  ]);
  const proposal = { title: 'H1 을 좁힌다', brief: '연구자의 승인을 먼저 요청한다', route: 'TEAM' };
  let refused = '';
  rig.respond(async (_r, tools) => {
    const named = { name: '묶음 크기', meaning: '묶음을 줄이면 정확도가 오른다' };
    const overlapped = { claim: 'H1', ...named, standing: 'OVERLAPPED', summary: 's', referenceIds: [refId] };
    refused = JSON.stringify(await tools.call('mcp__research__save_claim_check', { items: [overlapped] }));
    await tools.call('mcp__research__save_claim_check', {
      items: [{ claim: 'H1', ...named, standing: 'CONTESTED', summary: '어긋난다', referenceIds: [refId], proposal }],
      asks: [
        {
          stage: 'HYPOTHESIS',
          claims: ['H1'],
          question: '주장을 좁힐까요?',
          finding: '한 편이 어긋난다',
          recommend: 1,
          why: '결과를 본 뒤 고치면 밝혀야 한다',
          facts: [{ label: '어긋나는 논문', value: '1편 중 1편' }],
          options: [
            { label: '좁히기', effect: '주장 문장이 바뀐다', work: '좁힌 문장을 승인 요청으로 보인다' },
            { label: '유지하기', effect: '그대로 둔다' },
          ],
          detail: '원문',
        },
      ],
    });
  });
  await rig.json('POST', run, undefined, 202);
  await rig.idle();
  const v = await rig.json<ClaimCheckView>('GET', url);
  expect(v).toMatchObject({ compared: 1, stale: false, team: true });
  expect(v.items.map((i) => i.claim)).toEqual(['CC', 'H1']);
  // 확인된 겹침 기록이 없으면 「차별점 약함」으로 두지 못한다
  expect(refused).toContain('「겹침」 기록이 없습니다');
  // 해석이 다르면 고친 뜻으로 센다
  expect(v.items[1]).toMatchObject({
    counts: { SUPPORTS: { total: 1, confirmed: 1 }, CONTRADICTS: { total: 1, confirmed: 1 }, OVERLAPS: { total: 0 } },
    assessment: { standing: 'CONTESTED', unfounded: false, proposal, papers: [{ id: refId, title: 'Paper a' }] },
  });
  expect(rig.s.experiments.list(p.id)).toEqual([]);
  expect(rig.s.harnessStore.tasks(p.id)).toEqual([]);

  // 연구자의 답은 직접 정한 결정으로 남고, 한 번만 정한다
  const ask = v.asks[0];
  expect(ask).toMatchObject({ recommend: 1, answer: null, facts: [{ bar: null, note: null }] });
  const answer = `${url}/asks/${ask?.id}`;
  expect((await rig.call('POST', answer, { choice: 5 })).status).toBe(400);
  expect((await rig.call('POST', `${url}/asks/none`, { choice: 0 })).status).toBe(400);
  const kept = await rig.json<ClaimCheckView>('POST', answer, { choice: 1 });
  expect(kept.asks[0]?.answer?.choice).toBe(1);
  expect(rig.s.decisions.list(p.id)).toHaveLength(1);
  expect(rig.s.decisions.list(p.id)[0]).toMatchObject({ title: '주장을 좁힐까요?', outcome: '유지하기', source: 'approval' });
  expect((await rig.call('POST', answer, { choice: 0 })).status).toBe(400);

  // 사람이 고친 이름은 다시 점검해도 남는다
  expect(v.items[1]?.name).toEqual({ name: '묶음 크기', meaning: '묶음을 줄이면 정확도가 오른다' });
  const renamed = { name: '작은 묶음', meaning: '작을수록 낫다' };
  expect((await rig.call('PUT', `${url}/names/H1`, { name: ' ', meaning: '' })).status).toBe(400);
  await rig.json('PUT', `${url}/names/H1`, renamed);
  rig.s.records.saveClaimCheck(p.id, [
    { claim: 'H1', name: '새 이름', meaning: '', standing: 'OPEN', summary: 's', referenceIds: [], proposal: null },
  ]);
  expect((await rig.json<ClaimCheckView>('GET', url)).items[1]?.name).toEqual(renamed);
  rig.s.records.saveClaimCheck(p.id, [{ claim: 'H1', standing: 'CONTESTED', summary: '어긋난다', referenceIds: [refId], proposal: null }]);
  await Bun.sleep(2);
  rig.s.records.saveComparison(p.id, compared() as never);
  const later = await rig.json<ClaimCheckView>('GET', url);
  expect(later.stale).toBe(true);
  // 어긋난다던 기록이 다시 비교하면서 빠졌으면 지난 판단을 지금 것처럼 보이지 않는다
  expect(later.items[1]?.assessment).toMatchObject({ standing: 'CONTESTED', unfounded: true });
});

test('find_papers: 자세히 싣지 못한 논문도 제목은 모두 준다', () => {
  for (let i = 0; i < 14; i++) {
    addPaper(`n${i}`);
  }
  const text = lookupPapers({ root: p.root, references: rig.s.references.list(p.id), comparisons: [] }, {});
  expect(text).toContain('그 밖 3편');
  for (const ref of rig.s.references.list(p.id)) {
    expect(text).toContain(ref.title);
  }
});

test('다시 비교하면 확인된 판단을 남길지 뺄지 정해야 하고, 남긴 것은 검증을 이어 쓴다', async () => {
  charter();
  const two = [
    { stance: 'SUPPORTS', claim: 'H1', point: '하나', quote: QUOTE, page: 7 },
    { stance: 'SUPPORTS', claim: 'CC', point: '둘', quote: QUOTE, page: 8 },
    { stance: 'SUPPORTS', claim: 'H1', point: '셋', quote: QUOTE, page: 9 },
  ];
  rig.s.records.saveComparison(p.id, compared({ evidence: two }) as never);
  const confirmed = { verdict: 'CONFIRMED', quote: QUOTE, claim: 'H1' };
  // 근거가 되지 않는다고 가린 E3 도 넘겨야 같은 해석이 새 판단으로 되살아나지 않는다
  await verify([
    { ...confirmed, id: 'E1', page: 7 },
    { ...confirmed, id: 'E2', page: 8 },
    { ...confirmed, id: 'E3', page: 9, verdict: 'DIFFERS', correction: '아니다', stance: 'NONE' },
  ]);

  const fresh = compared({ evidence: [{ ...two[0], point: '새로 읽음', page: 3 }] });
  const errors: string[] = [];
  let prompt = '';
  rig.respond(async (request, tools) => {
    if (!request.prompt.includes('내 연구와 참고 문헌을 비교하라')) {
      return;
    }
    prompt = request.prompt;
    const save = async (over: object) => JSON.stringify(await tools.call('mcp__research__save_comparison', { ...fresh, ...over }));
    errors.push(
      await save({}),
      await save({ keep: ['E2', 'E3', 'E9'] }),
      await save({ keep: ['E1', 'E2', 'E3'], drop: [{ id: 'E1', reason: '다시 적음' }] }),
    );
    // 한 작업에서 두 번 적어도 시작할 때의 번호가 그대로 통한다
    await save({ keep: ['E2', 'E3'], drop: [{ id: 'E1', reason: '다시 적음' }] });
    errors.push(await save({ keep: ['E2', 'E3'], drop: [{ id: 'E1', reason: '다시 적음' }] }));
  });
  await rig.json('POST', `/api/projects/${p.id}/jobs/compare`, {}, 202);
  await rig.idle();
  expect(prompt).toContain('E2 [확인됨] CC');
  expect(prompt).toContain('E3 [해석이 다름] H1 뒷받침 → 근거 아님');
  expect(errors[0]).toContain('E1 [확인됨] H1');
  expect(errors[0]).toContain('E2 [확인됨] CC');
  expect(errors[1]).toContain('E9');
  expect(errors[2]).toContain('한 번씩만');
  expect(errors[3]).toContain('비교를 기록했습니다');
  const [item] = (await comps()).items;
  expect(item?.evidence.map((e) => [e.id, e.point, e.state])).toEqual([
    ['E1', '새로 읽음', 'PENDING'],
    ['E2', '둘', 'CONFIRMED'],
    ['E3', '셋', 'DIFFERS'],
  ]);

  // PDF 가 바뀌면 앞 확인은 다른 원문을 본 것이라 정할 것이 없다
  utimesSync(join(p.root, 'references/a.pdf'), new Date(1), new Date(1));
  expect(rig.s.records.settled(p.id, refId, [])).toEqual([]);
});

test('비교하지 않고 끝난 문헌은 작업 기록에 남고, 초록만 있는 문헌도 비교할 목록에 든다', async () => {
  const other = addPaper('b');
  rig.db.update(reference).set({ status: 'LINK_ONLY', summary: '초록' }).where(eq(reference.id, other)).run();
  const seen: ClaudeRunRequest[] = [];
  rig.respond(claude(seen));
  await compare();
  expect(seen[0]?.prompt).toContain('참고 문헌 2편마다');
  expect(seen[0]?.prompt).toContain(`id ${other}, 초록만 있음`);
  const [job] = await rig.json<JobView[]>('GET', `/api/projects/${p.id}/jobs?kind=COMPARE`);
  expect(JSON.stringify(rig.s.jobs.store.events(job!.id))).toContain('비교하지 않고 끝난 문헌 1편: Paper b');
});
