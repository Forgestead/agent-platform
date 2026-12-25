import { afterEach, describe, expect, test } from 'bun:test';

import { BRIEFS_MAX_CHARS, buildContext, jobPrompt, systemAppend } from '../src/jobs/prompts.ts';
import { timeScript } from '../src/stage/reading-time.ts';
import { buildPptx, samplePlan, tinyPdf, utf8 } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

function finish(projectId: number): void {
  for (const job of h.jobs.list({ scope: String(projectId), statuses: ['QUEUED', 'RUNNING'] })) {
    h.jobs.finish(job.id, 'DONE');
    if (job.kind === 'MATERIAL') {
      h.assets.finishFromJob(h.jobs.find(job.id)!);
    }
  }
}

/** 자료 둘(분석 끝)과 설명 둘이 있는 프로젝트. */
function project() {
  h = harness();
  const p = h.projects.create('Bun 소개');
  h.projects.setProduction(p.id, 'SHOOT');
  const pdf = h.assets.addMaterial(p.id, '기획서.pdf', tinyPdf(['a', 'b']));
  const deck = h.assets.addMaterial(p.id, 'deck.pptx', buildPptx([{ paragraphs: [['장']] }]));
  h.assets.saveNotes(pdf.id, {
    summary: 'Bun 의 속도를 다룬 자료',
    keyPoints: ['3배 빠름', '설치 하나'],
    usefulSpots: [{ page: 2, note: '벤치마크 표' }],
  });
  h.assets.saveNotes(deck.id, { summary: '발표 자료', keyPoints: ['데모'], usefulSpots: [] });
  h.assets.addBrief(p.id, '요청.md', utf8('# 요청\n대상: 주니어 개발자\n길이: 3분'));
  h.assets.writeBrief(p.id, '말투.txt', '친근하게, 반말 금지');
  finish(p.id);
  return { projectId: p.id, pdfId: pdf.id, deckId: deck.id };
}

describe('시스템 프롬프트 덧붙임(설계 6.3)', () => {
  test('규칙: 파일을 쓰지 않고 기록 도구로, 답은 짧게, 모호하면 질문', () => {
    const { projectId } = project();
    const text = systemAppend(buildContext({ projects: h.projects, assets: h.assets, stages: h.stages }, projectId, 'PLAN', null));
    expect(text).toContain('파일을 만들거나 고치지 않는다');
    expect(text).toContain('mcp__video__');
    expect(text).toContain('5줄 이내');
    expect(text).toContain('ask_question');
    expect(text).toContain('초당 7자');
  });

  test('설명 전문과 자료 목록·분석 요약', () => {
    const { projectId, pdfId, deckId } = project();
    const text = systemAppend(buildContext({ projects: h.projects, assets: h.assets, stages: h.stages }, projectId, 'PLAN', null));
    expect(text).toContain('대상: 주니어 개발자\n길이: 3분');
    expect(text).toContain('친근하게, 반말 금지');
    expect(text).toContain('briefs/요청.md');
    expect(text).toContain(`자료 #${pdfId}`);
    expect(text).toContain('materials/기획서.pdf');
    expect(text).toContain('PDF, 약 2쪽');
    expect(text).toContain('Bun 의 속도를 다룬 자료');
    expect(text).toContain('3배 빠름');
    expect(text).toContain('p.2 벤치마크 표');
    expect(text).toContain(`자료 #${deckId}`);
    expect(text).toContain('materials/deck.pptx.md');
  });

  test('너무 긴 설명은 줄이고 파일을 읽으라고 안내한다', () => {
    h = harness();
    const p = h.projects.create('긴 설명');
    h.assets.writeBrief(p.id, '긴.md', '가'.repeat(BRIEFS_MAX_CHARS + 500));
    const text = systemAppend(buildContext({ projects: h.projects, assets: h.assets, stages: h.stages }, p.id, 'PLAN', null));
    expect(text).toContain('briefs/긴.md 를 Read 로');
    expect(text.length).toBeLessThan(BRIEFS_MAX_CHARS + 5000);
  });

  test('승인된 이전 단계 기록: 대본은 기획을, 장면은 기획과 대본을', () => {
    const { projectId, pdfId } = project();
    const plan = h.stages.run(projectId, 'PLAN');
    const pv = h.stages.save(projectId, 'PLAN', plan.id, samplePlan(pdfId, '빠른 런타임'));
    finish(projectId);
    const scriptJob = h.stages.approve(projectId, 'PLAN', pv.id).next!;
    const deps = { projects: h.projects, assets: h.assets, stages: h.stages };
    const forScript = systemAppend(buildContext(deps, projectId, 'SCRIPT', null));
    expect(forScript).toContain('승인된 기획');
    expect(forScript).toContain('# 기획 v1: 빠른 런타임');
    expect(forScript).toContain('| 1 | 도입 (intro) | 15 |');
    const sv = h.stages.save(
      projectId,
      'SCRIPT',
      scriptJob.id,
      timeScript([{ id: 'intro', name: '도입', seconds: 15, narration: '안녕하세요 여러분', onScreenText: '' }]),
    );
    finish(projectId);
    h.stages.approve(projectId, 'SCRIPT', sv.id);
    const forScenes = systemAppend(buildContext(deps, projectId, 'SCENES', null));
    expect(forScenes).toContain('# 기획 v1');
    expect(forScenes).toContain('# 대본 v1');
    expect(forScenes).toContain('> 안녕하세요 여러분');
  });

  test('답한 질문과 아직 답이 없는 질문', () => {
    const { projectId } = project();
    const job = h.stages.run(projectId, 'PLAN');
    const q1 = h.stages.ask(projectId, 'PLAN', job.id, '대상 나이는?', '말투를 정하려고');
    h.stages.ask(projectId, 'PLAN', job.id, '채널 이름은?', '도입 인사에 넣으려고');
    h.stages.answer(projectId, q1.id, '20대 후반');
    const text = systemAppend(buildContext({ projects: h.projects, assets: h.assets, stages: h.stages }, projectId, 'PLAN', null));
    expect(text).toContain('답한 질문');
    expect(text).toContain('대상 나이는?');
    expect(text).toContain('20대 후반');
    expect(text).toContain('아직 답이 없는 질문');
    expect(text).toContain('채널 이름은?');
  });

  test('피드백 반영: 그 단계의 피드백(전체 글 + 항목별 코멘트를 이름으로)과 고칠 판', () => {
    const { projectId, pdfId } = project();
    const job = h.stages.run(projectId, 'PLAN');
    const v1 = h.stages.save(projectId, 'PLAN', job.id, samplePlan(pdfId));
    finish(projectId);
    h.stages.feedback(projectId, 'PLAN', v1.id, {
      text: '전체적으로 더 짧게',
      comments: [
        { item: 'section:intro', text: '도입은 5초로' },
        { item: 'message:2', text: '이 메시지는 빼자' },
      ],
    });
    const text = systemAppend(buildContext({ projects: h.projects, assets: h.assets, stages: h.stages }, projectId, 'PLAN', v1.id));
    expect(text).toContain('이번 피드백(기획 v1)');
    expect(text).toContain('전체적으로 더 짧게');
    expect(text).toContain('구성 「도입」(intro): 도입은 5초로');
    expect(text).toContain('핵심 메시지 2 「쉽다」: 이 메시지는 빼자');
    expect(text).toContain('고칠 버전');
    expect(text).toContain('# 기획 v1: 영상 기획');
  });
});

describe('작업 글', () => {
  test('자료 분석: 자료 id·경로, PPTX 는 추출한 텍스트을 읽으라고', () => {
    const { projectId, pdfId, deckId } = project();
    const deps = { projects: h.projects, assets: h.assets, stages: h.stages };
    const pdf = jobPrompt(buildContext(deps, projectId, null, null), { kind: 'MATERIAL', asset: h.assets.get(pdfId) });
    expect(pdf).toContain(`자료 #${pdfId}`);
    expect(pdf).toContain('materials/기획서.pdf');
    expect(pdf).toContain(`save_material_notes(assetId: ${pdfId})`);
    const deck = jobPrompt(buildContext(deps, projectId, null, null), { kind: 'MATERIAL', asset: h.assets.get(deckId) });
    expect(deck).toContain('materials/deck.pptx.md');
    expect(deck).toContain('PPTX 파일은 직접 읽지');
  });

  test('단계와 다시 하기', () => {
    const { projectId } = project();
    const ctx = buildContext({ projects: h.projects, assets: h.assets, stages: h.stages }, projectId, 'PLAN', null);
    expect(jobPrompt(ctx, { kind: 'PLAN' })).toContain('save_plan');
    expect(jobPrompt(ctx, { kind: 'SCRIPT' })).toContain('save_script');
    expect(jobPrompt(ctx, { kind: 'SCENES' })).toContain('save_scenes');
    const revise = jobPrompt(ctx, { kind: 'REVISE', stage: 'SCRIPT', version: 2 });
    expect(revise).toContain('대본(v2)');
    expect(revise).toContain('피드백');
    expect(revise).toContain('save_script');
  });
});
