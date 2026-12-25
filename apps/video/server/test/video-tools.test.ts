import { log } from '@forgestead/agent-core/log.ts';
import { callSdkTool } from '@forgestead/agent-core/testing/fake-claude.ts';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import type { PlanData, ScenesData, ScriptData } from '../src/api/stage-data.ts';
import { createVideoServer, type ToolContext, toolName, VIDEO_SERVER, VIDEO_TOOLS, type VideoToolName } from '../src/tools/video-tools.ts';
import { buildPptx, samplePlan, tinyPdf, undercountedPdf } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

interface Setup {
  readonly projectId: number;
  readonly pdfId: number;
  readonly pptxId: number;
  readonly pdfJob: number;
}

/** PDF(1쪽)·PPTX(2장) 자료가 있는 프로젝트. */
function setup(): Setup {
  h = harness();
  const p = h.projects.create('도구');
  h.projects.setProduction(p.id, 'SHOOT');
  const pdf = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
  const pptx = h.assets.addMaterial(p.id, 'deck.pptx', buildPptx([{ paragraphs: [['1']] }, { paragraphs: [['2']] }]));
  return { projectId: p.id, pdfId: pdf.id, pptxId: pptx.id, pdfJob: pdf.jobId! };
}

function finishMaterials(s: Setup): void {
  for (const id of [s.pdfId, s.pptxId]) {
    h.assets.saveNotes(id, { summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
    const row = h.assets.get(id);
    h.jobs.finish(row.jobId!, 'DONE');
    h.assets.finishFromJob(h.jobs.find(row.jobId!)!);
  }
}

function ctx(s: Setup, partial: Partial<ToolContext>): ToolContext {
  const settings = { category: null, targetSec: null };
  return {
    projectId: s.projectId,
    jobId: 0,
    stage: null,
    assetId: null,
    settings,
    charsPerSec: 7,
    assets: h.assets,
    stages: h.stages,
    ...partial,
  };
}

async function call(context: ToolContext, tool: VideoToolName, input: Record<string, unknown>) {
  const server = createVideoServer(context, [tool]);
  const result = await callSdkTool({ [VIDEO_SERVER]: server }, toolName(tool), input);
  const text = result.content.map((c) => ('text' in c ? c.text : '')).join('\n');
  return { isError: result.isError === true, text };
}

/** 기획 작업 하나를 접수하고 그 작업으로 부르는 문맥. */
function planContext(s: Setup): ToolContext {
  finishMaterials(s);
  const job = h.stages.run(s.projectId, 'PLAN');
  return ctx(s, { jobId: job.id, stage: 'PLAN' });
}

/** 기획을 승인해 대본 작업이 접수된 문맥. */
function scriptContext(s: Setup): ToolContext {
  const plan = planContext(s);
  const row = h.stages.save(s.projectId, 'PLAN', plan.jobId, samplePlan(s.pdfId));
  h.jobs.finish(plan.jobId, 'DONE');
  const next = h.stages.approve(s.projectId, 'PLAN', row.id).next!;
  return ctx(s, { jobId: next.id, stage: 'SCRIPT' });
}

const SCRIPT_INPUT = {
  sections: [
    { id: 'intro', name: '도입', seconds: 15, narration: '안녕하세요 반갑습니다', onScreenText: '제목' },
    { id: 'body', name: '본론', seconds: 2, narration: '가'.repeat(30), onScreenText: '' },
  ],
};

describe('도구 목록', () => {
  test('다섯 도구, 이름은 mcp__video__<도구>', () => {
    h = harness();
    expect([...VIDEO_TOOLS]).toEqual(['save_material_notes', 'save_plan', 'save_script', 'save_scenes', 'ask_question']);
    expect(toolName('save_plan')).toBe('mcp__video__save_plan');
  });

  test('작업에 준 도구만 서버에 싣는다', async () => {
    const s = setup();
    const server = createVideoServer(ctx(s, { assetId: s.pdfId }), ['save_material_notes']);
    const result = await callSdkTool({ video: server }, 'mcp__video__save_plan', {});
    expect(result.isError).toBe(true);
  });
});

describe('save_material_notes', () => {
  const valid = (assetId: number) => ({
    assetId,
    summary: '제품 소개 자료',
    keyPoints: ['빠름', '쉬움'],
    usefulSpots: [
      { page: 1, note: '표지 그림' },
      { page: null, note: '전체 흐름' },
    ],
  });

  test('서버 동작: 자료 분석을 저장한다', async () => {
    const s = setup();
    const r = await call(ctx(s, { jobId: s.pdfJob, assetId: s.pdfId }), 'save_material_notes', valid(s.pdfId));
    expect(r.isError).toBe(false);
    expect(r.text).toContain('저장');
    expect(h.assets.get(s.pdfId).analysis).toEqual({
      summary: '제품 소개 자료',
      keyPoints: ['빠름', '쉬움'],
      usefulSpots: [
        { page: 1, note: '표지 그림' },
        { page: null, note: '전체 흐름' },
      ],
    });
  });

  test('입력 검사: 빈 요약, 빈 핵심 포인트, 다른 작업의 자료, 쪽 번호 넘침', async () => {
    const s = setup();
    const c = ctx(s, { jobId: s.pdfJob, assetId: s.pdfId });
    expect((await call(c, 'save_material_notes', { ...valid(s.pdfId), summary: '' })).isError).toBe(true);
    expect((await call(c, 'save_material_notes', { ...valid(s.pdfId), keyPoints: [] })).isError).toBe(true);
    const other = await call(c, 'save_material_notes', valid(s.pptxId));
    expect(other).toMatchObject({ isError: true });
    expect(other.text).toContain(`자료 id 는 ${s.pdfId}`);
    expect(h.assets.get(s.pdfId).analysis).toBeNull();
  });

  test('PDF 쪽 수는 어림이라 그보다 큰 쪽 번호도 받는다(적게 셀 수 있다)', async () => {
    const s = setup();
    const pdf = h.assets.addMaterial(s.projectId, 'packed.pdf', undercountedPdf());
    expect(h.assets.get(pdf.id).pages).toBe(1);
    const c = ctx(s, { jobId: pdf.jobId!, assetId: pdf.id });
    const r = await call(c, 'save_material_notes', { ...valid(pdf.id), usefulSpots: [{ page: 3, note: '셋째 쪽 표' }] });
    expect(r.isError).toBe(false);
    expect(h.assets.get(pdf.id).analysis?.usefulSpots).toEqual([{ page: 3, note: '셋째 쪽 표' }]);
  });

  test('PPTX 는 슬라이드 수가 정확하다: 그보다 큰 번호는 거부, 파일 번호가 띄엄띄엄이어도 차례 번호로 받는다', async () => {
    const s = setup();
    const deck = h.assets.addMaterial(
      s.projectId,
      'gaps.pptx',
      buildPptx([{ paragraphs: [['하나']] }, { paragraphs: [['둘']] }, { paragraphs: [['열']] }], { numbers: [1, 2, 10] }),
    );
    expect(h.assets.get(deck.id).pages).toBe(3);
    const c = ctx(s, { jobId: deck.jobId!, assetId: deck.id });
    const over = await call(c, 'save_material_notes', { ...valid(deck.id), usefulSpots: [{ page: 4, note: '없는 장' }] });
    expect(over).toMatchObject({ isError: true });
    expect(over.text).toContain('슬라이드 3장');
    const last = await call(c, 'save_material_notes', { ...valid(deck.id), usefulSpots: [{ page: 3, note: '마지막 장' }] });
    expect(last.isError).toBe(false);
  });
});

describe('save_plan', () => {
  test('서버 동작: 새 판(1판 DRAFT)과 구성 합계 안내', async () => {
    const s = setup();
    const c = planContext(s);
    const plan = samplePlan(s.pptxId);
    const r = await call(c, 'save_plan', plan as unknown as Record<string, unknown>);
    expect(r).toMatchObject({ isError: false });
    expect(r.text).toContain('기획(v1)');
    expect(r.text).toContain('구성 2개');
    // 기획의 길이는 「길이」로 적는다(「목표」는 프로젝트 설정의 목표 길이에만 쓴다)
    expect(r.text).toContain('합계 1분 / 길이 1분');
    expect(r.text).not.toContain('목표');
    const row = h.stages.current(s.projectId, 'PLAN')!;
    expect(row).toMatchObject({ version: 1, status: 'DRAFT', jobId: c.jobId });
    expect((row.data as PlanData).sections[0]!.materials).toEqual([{ assetId: s.pptxId, page: 1 }]);
  });

  test('입력 검사: 겹친 구성 id, 잘못된 id, 0초, 없는 자료, 쪽 넘침, 설명은 자료가 아님', async () => {
    const s = setup();
    const c = planContext(s);
    const base = samplePlan(s.pdfId);
    const bad = async (plan: PlanData, expected: string) => {
      const r = await call(c, 'save_plan', plan as unknown as Record<string, unknown>);
      expect(r.isError).toBe(true);
      expect(r.text).toContain(expected);
    };
    await bad({ ...base, sections: [base.sections[0]!, { ...base.sections[1]!, id: 'intro' }] }, '겹칩니다');
    await bad({ ...base, sections: [{ ...base.sections[0]!, id: '도입!' }] }, 'id');
    await bad({ ...base, sections: [{ ...base.sections[0]!, seconds: 0 }] }, 'seconds');
    await bad({ ...base, sections: [{ ...base.sections[0]!, materials: [{ assetId: 999, page: null }] }] }, '999');
    await bad({ ...base, sections: [{ ...base.sections[0]!, materials: [{ assetId: s.pptxId, page: 3 }] }] }, '슬라이드 2장');
    const brief = h.assets.writeBrief(s.projectId, '설명.md', '글');
    await bad({ ...base, sections: [{ ...base.sections[0]!, materials: [{ assetId: brief.id, page: null }] }] }, `${brief.id}`);
    expect(h.stages.current(s.projectId, 'PLAN')).toBeNull();
  });

  test('기획 작업이 아니면 거부한다', async () => {
    const s = setup();
    const r = await call(ctx(s, { jobId: s.pdfJob, stage: null }), 'save_plan', samplePlan() as unknown as Record<string, unknown>);
    expect(r.isError).toBe(true);
  });
});

describe('save_script', () => {
  test('서버 동작: 새 판과 읽는 시간·넘침 계산, 빠진 구성 안내', async () => {
    const s = setup();
    const c = scriptContext(s);
    const r = await call(c, 'save_script', { sections: [SCRIPT_INPUT.sections[1]!] });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('넘침 1개');
    expect(r.text).toContain('intro');
    const data = h.stages.current(s.projectId, 'SCRIPT')!.data as ScriptData;
    expect(data.sections[0]).toMatchObject({ id: 'body', readingSec: 4.3, overflow: true });
  });

  test('입력 검사: 기획에 없는 구성 id, 겹친 구성 id', async () => {
    const s = setup();
    const c = scriptContext(s);
    const unknown = await call(c, 'save_script', { sections: [{ ...SCRIPT_INPUT.sections[0]!, id: 'outro' }] });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('outro');
    const dup = await call(c, 'save_script', { sections: [SCRIPT_INPUT.sections[0]!, SCRIPT_INPUT.sections[0]!] });
    expect(dup).toMatchObject({ isError: true });
    expect(h.stages.current(s.projectId, 'SCRIPT')).toBeNull();
  });
});

describe('save_scenes', () => {
  /** 대본까지 승인해 장면 작업이 접수된 문맥. */
  async function scenesContext(s: Setup): Promise<ToolContext> {
    const c = scriptContext(s);
    await call(c, 'save_script', SCRIPT_INPUT);
    h.jobs.finish(c.jobId, 'DONE');
    const next = h.stages.approve(s.projectId, 'SCRIPT', h.stages.current(s.projectId, 'SCRIPT')!.id).next!;
    return ctx(s, { jobId: next.id, stage: 'SCENES' });
  }

  const scene = (no: number, extra: Record<string, unknown> = {}) => ({
    no,
    seconds: 5,
    visual: '로고 애니메이션',
    narration: '안녕하세요',
    sources: [],
    shot: 'GRAPHIC',
    note: '',
    sectionId: 'intro',
    ...extra,
  });

  test('서버 동작: 장면 번호 순으로 새 판, 합계 초', async () => {
    const s = setup();
    const c = await scenesContext(s);
    const r = await call(c, 'save_scenes', { scenes: [scene(2), scene(1, { sources: [{ assetId: s.pdfId, page: 1 }] })] });
    expect(r).toMatchObject({ isError: false });
    expect(r.text).toContain('장면 2개');
    const data = h.stages.current(s.projectId, 'SCENES')!.data as ScenesData;
    expect(data.scenes.map((x) => x.no)).toEqual([1, 2]);
    expect(data.totalSec).toBe(10);
  });

  test('입력 검사: 겹친 장면 번호, 모르는 종류, 없는 구성, 없는 자료', async () => {
    const s = setup();
    const c = await scenesContext(s);
    expect((await call(c, 'save_scenes', { scenes: [scene(1), scene(1)] })).text).toContain('겹칩니다');
    expect((await call(c, 'save_scenes', { scenes: [scene(1, { shot: 'DRONE' })] })).isError).toBe(true);
    expect((await call(c, 'save_scenes', { scenes: [scene(1, { sectionId: 'nope' })] })).text).toContain('nope');
    expect((await call(c, 'save_scenes', { scenes: [scene(1, { sources: [{ assetId: 777, page: null }] })] })).text).toContain('777');
    expect(h.stages.current(s.projectId, 'SCENES')).toBeNull();
  });
});

describe('ask_question', () => {
  test('서버 동작: 그 단계의 「확인할 것」 질문', async () => {
    const s = setup();
    const c = planContext(s);
    const r = await call(c, 'ask_question', { question: '영상 길이는 3분이 맞나요?', why: '설명과 자료가 다릅니다' });
    expect(r.isError).toBe(false);
    expect(h.stages.questions(s.projectId)).toMatchObject([
      { stage: 'PLAN', text: '영상 길이는 3분이 맞나요?', why: '설명과 자료가 다릅니다', status: 'OPEN', jobId: c.jobId },
    ]);
  });

  test('입력 검사: 빈 질문, 단계 작업이 아님', async () => {
    const s = setup();
    expect((await call(planContext(s), 'ask_question', { question: '', why: '이유' })).isError).toBe(true);
    expect((await call(ctx(s, { jobId: s.pdfJob }), 'ask_question', { question: '왜?', why: '이유' })).isError).toBe(true);
  });
});

describe('도구 결과의 오류 글', () => {
  test('입력 오류가 아닌 서버 오류(예: 작업 중 프로젝트를 지워 FOREIGN KEY)는 원문 대신 사람이 읽을 이유를 주고, 원문은 로그에', async () => {
    const s = setup();
    const c = planContext(s);
    h.projects.remove(s.projectId);
    const logged: string[] = [];
    const spy = spyOn(log, 'error').mockImplementation((message: string) => {
      logged.push(message);
    });
    // 자료 인용이 없는 기획 — 입력 검사는 통과하고 저장(DB)에서 걸린다
    const base = samplePlan(s.pdfId);
    const plan = { ...base, sections: base.sections.map((x) => ({ ...x, materials: [] })) };
    try {
      const r = await call(c, 'save_plan', plan as unknown as Record<string, unknown>);
      expect(r.isError).toBe(true);
      expect(r.text).not.toMatch(/FOREIGN|constraint|SQLITE|sqlite/i);
      expect(r.text).toContain('서버가 기획을 저장하지 못했습니다');
      expect(logged.join('\n')).toMatch(/save_plan/);
      expect(logged.join('\n')).toMatch(/FOREIGN KEY|constraint/i);
    } finally {
      spy.mockRestore();
    }
  });

  test('입력 오류(검사에 걸림)는 그 이유를 그대로 준다', async () => {
    const s = setup();
    const c = planContext(s);
    const r = await call(c, 'save_plan', { ...samplePlan(s.pdfId), sections: [] } as unknown as Record<string, unknown>);
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain('서버가');
  });
});
