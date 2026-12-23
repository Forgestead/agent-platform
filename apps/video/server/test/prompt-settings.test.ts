import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { CATEGORIES, CATEGORY_LABELS, type ProjectSettings } from '../src/api/stage-data.ts';
import { BRIEFS_MAX_CHARS, buildContext, CATEGORY_GUIDES, jobPrompt, systemAppend } from '../src/jobs/prompts.ts';
import { samplePlan, tinyPdf, utf8 } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;

afterEach(async () => {
  await h?.close();
});

function finish(projectId: number): void {
  for (const job of h.jobs.list({ scope: String(projectId), statuses: ['QUEUED', 'RUNNING'] })) {
    h.jobs.finish(job.id, 'DONE');
    if (job.kind === 'MATERIAL') {
      h.assets.finishFromJob(h.jobs.find(job.id)!);
    }
  }
}

/** 자료 하나(분석 끝)와 설명 하나가 있는 프로젝트. */
function project(settings: Partial<ProjectSettings> = {}) {
  h = harness();
  const p = h.projects.create('사내 발표', settings);
  const pdf = h.assets.addMaterial(p.id, '기획서.pdf', tinyPdf(['a', 'b', 'c']));
  h.assets.saveNotes(pdf.id, { summary: '속도를 다룬 자료', keyPoints: ['3배 빠름'], usefulSpots: [{ page: 3, note: '그래프' }] });
  const brief = h.assets.addBrief(p.id, '요청.md', utf8('# 요청\n대상: 주니어 개발자'));
  finish(p.id);
  return { projectId: p.id, pdfId: pdf.id, briefId: brief.id };
}

function deps() {
  return { projects: h.projects, assets: h.assets, stages: h.stages };
}

function append(projectId: number, stage: 'PLAN' | 'SCRIPT' | 'SCENES' | null, reviseId: number | null = null): string {
  return systemAppend(buildContext(deps(), projectId, stage, reviseId));
}

describe('분류별 지침', () => {
  test('지침 표는 모든 분류를 다룬다(분류를 늘리면 여기서 걸린다)', () => {
    expect(Object.keys(CATEGORY_GUIDES).sort()).toEqual([...CATEGORIES].sort());
    for (const category of CATEGORIES) {
      expect(CATEGORY_GUIDES[category].length).toBeGreaterThan(0);
    }
  });

  test('강의: 학습 목표, 개념 -> 예시 -> 정리, 차분히 가르치는 어조, 단계별 설명', () => {
    const { projectId } = project({ category: 'LECTURE' });
    const text = append(projectId, 'PLAN');
    expect(text).toContain('## 영상 설정');
    expect(text).toContain(`- 분류: ${CATEGORY_LABELS.LECTURE}`);
    for (const word of ['학습 목표', '개념 -> 예시 -> 정리', '차분히 가르치는', '단계별']) {
      expect(text).toContain(word);
    }
    expect(text).not.toContain('문제 -> 제안 -> 근거 -> 맺음');
  });

  test('발표: 청중 설득, 문제 -> 제안 -> 근거 -> 맺음, 핵심 메시지 반복, 발표자 화면 중심', () => {
    const { projectId } = project({ category: 'TALK' });
    const text = append(projectId, 'PLAN');
    expect(text).toContain(`- 분류: ${CATEGORY_LABELS.TALK}`);
    for (const word of ['청중을 설득', '문제 -> 제안 -> 근거 -> 맺음', '되풀이', '발표자']) {
      expect(text).toContain(word);
    }
    expect(text).not.toContain('개념 -> 예시 -> 정리');
  });

  test('분류 지침은 자료 분석, 대본, 장면 작업에도 실린다', () => {
    const { projectId } = project({ category: 'TALK' });
    for (const stage of [null, 'SCRIPT', 'SCENES'] as const) {
      expect(append(projectId, stage)).toContain('- 분류: 발표');
    }
  });

  test('분류도 목표 길이도 없으면(옛 프로젝트) 설정 절을 싣지 않는다', () => {
    const { projectId } = project();
    const text = append(projectId, 'PLAN');
    expect(text).not.toContain('## 영상 설정');
    expect(text).not.toContain('목표 길이');
  });
});

describe('목표 길이', () => {
  test('기획 작업에 「목표 길이는 N분(M초)이다」와 허용 범위를 싣는다', () => {
    const { projectId } = project({ targetSec: 600 });
    const text = append(projectId, 'PLAN');
    expect(text).toContain('## 영상 설정');
    expect(text).toContain('목표 길이는 10분(600초)이다');
    expect(text).toContain('540~660초');
    const job = jobPrompt(buildContext(deps(), projectId, 'PLAN', null), { kind: 'PLAN' });
    expect(job).toContain('목표 길이는 10분(600초)이다');
    expect(job).toContain('save_plan');
  });

  test('분으로 떨어지지 않는 길이도 읽기 좋게 적는다', () => {
    const { projectId } = project({ targetSec: 90 });
    expect(append(projectId, 'PLAN')).toContain('목표 길이는 1분 30초(90초)이다');
  });

  test('기획을 다시 할 때도 싣는다', () => {
    const { projectId, pdfId } = project({ targetSec: 600 });
    const job = h.stages.run(projectId, 'PLAN');
    const v1 = h.stages.save(projectId, 'PLAN', job.id, samplePlan(pdfId));
    finish(projectId);
    h.stages.feedback(projectId, 'PLAN', v1.id, { text: '더 길게', comments: [] });
    const ctx = buildContext(deps(), projectId, 'PLAN', v1.id);
    expect(systemAppend(ctx)).toContain('목표 길이는 10분(600초)이다');
    expect(jobPrompt(ctx, { kind: 'REVISE', stage: 'PLAN', version: 1 })).toContain('목표 길이는 10분(600초)이다');
  });

  test('대본, 장면, 자료 분석에는 싣지 않는다(길이는 승인된 기획이 정한다)', () => {
    const { projectId } = project({ category: 'LECTURE', targetSec: 600 });
    for (const stage of [null, 'SCRIPT', 'SCENES'] as const) {
      expect(append(projectId, stage)).not.toContain('목표 길이');
    }
    const ctx = buildContext(deps(), projectId, 'SCRIPT', null);
    expect(jobPrompt(ctx, { kind: 'SCRIPT' })).not.toContain('목표 길이');
    expect(jobPrompt(ctx, { kind: 'REVISE', stage: 'SCRIPT', version: 1 })).not.toContain('목표 길이');
  });

  test('프롬프트에 싣는 기획 문서에는 만들 때 설정 줄이 없다(대본, 장면, 다시 하기)', () => {
    const { projectId, pdfId } = project({ category: 'TALK', targetSec: 600 });
    const job = h.stages.run(projectId, 'PLAN');
    const plan = { ...samplePlan(pdfId), durationSec: 600, madeWith: { category: 'TALK' as const, targetSec: 600 } };
    const v1 = h.stages.save(projectId, 'PLAN', job.id, plan);
    finish(projectId);
    // 다시 하기: 고칠 판(1판)의 md 에 옛 설정이 실리지 않는다. 지금 설정만 「영상 설정」에 간다
    h.projects.update(projectId, { targetSec: 300 });
    h.stages.feedback(projectId, 'PLAN', v1.id, { text: '줄여 주세요', comments: [] });
    const revise = systemAppend(buildContext(deps(), projectId, 'PLAN', v1.id));
    expect(revise).toContain('## 고칠 버전(기획 v1)');
    expect(revise).not.toContain('만들 때 설정');
    expect(revise).not.toContain('목표 길이 10분');
    expect(revise).toContain('목표 길이는 5분(300초)이다');
    finish(projectId);
    // 대본, 장면: 승인된 기획 문서에 목표 길이가 실리지 않는다(길이는 기획의 「길이」로 간다)
    h.stages.approve(projectId, 'PLAN', v1.id);
    finish(projectId);
    for (const stage of ['SCRIPT', 'SCENES'] as const) {
      const text = append(projectId, stage);
      expect(text).toContain('## 승인된 기획(v1)');
      expect(text).not.toContain('만들 때 설정');
      expect(text).not.toContain('목표 길이');
      expect(text).toContain('- 길이: 10분');
    }
    // 폴더의 단계 문서에는 남는다
    expect(readFileSync(join(h.projects.dirOf(projectId), 'outputs', 'plan.v1.md'), 'utf8')).toContain(
      '- 만들 때 설정: 분류 발표, 목표 길이 10분',
    );
  });

  test('목표 길이를 지우면 기획 다시 하기에 「지금은 목표 길이가 없다」를 싣는다', () => {
    const { projectId, pdfId } = project({ category: 'LECTURE', targetSec: 600 });
    const job = h.stages.run(projectId, 'PLAN');
    const v1 = h.stages.save(projectId, 'PLAN', job.id, { ...samplePlan(pdfId), madeWith: { category: 'LECTURE', targetSec: 600 } });
    finish(projectId);
    h.projects.update(projectId, { targetSec: null });
    h.stages.feedback(projectId, 'PLAN', v1.id, { text: '자유롭게', comments: [] });
    const ctx = buildContext(deps(), projectId, 'PLAN', v1.id);
    const cleared = '지금은 목표 길이가 없다(고칠 버전을 만들 때의 목표 길이: 10분). 앞의 길이 제한은 따르지 않는다.';
    expect(systemAppend(ctx)).toContain(`- ${cleared}`);
    expect(jobPrompt(ctx, { kind: 'REVISE', stage: 'PLAN', version: 1 })).toContain(cleared);
    expect(systemAppend(ctx)).not.toContain('목표 길이는 10분');
  });

  test('분류를 지워도 기획 다시 하기에 「지금은 분류가 없다」를 싣는다', () => {
    const { projectId, pdfId } = project({ category: 'TALK' });
    const job = h.stages.run(projectId, 'PLAN');
    const v1 = h.stages.save(projectId, 'PLAN', job.id, { ...samplePlan(pdfId), madeWith: { category: 'TALK', targetSec: null } });
    finish(projectId);
    h.projects.update(projectId, { category: null });
    h.stages.feedback(projectId, 'PLAN', v1.id, { text: '다시', comments: [] });
    const text = systemAppend(buildContext(deps(), projectId, 'PLAN', v1.id));
    expect(text).toContain('## 영상 설정');
    expect(text).toContain('- 지금은 분류가 없다(고칠 버전을 만들 때의 분류: 발표). 앞의 분류 지침은 따르지 않는다.');
    expect(text).not.toContain('목표 길이');
  });

  test('처음부터 설정이 없던 판의 다시 하기는 앞과 같다(지운 것 안내 없음)', () => {
    const { projectId, pdfId } = project();
    const job = h.stages.run(projectId, 'PLAN');
    // 0.2.0 의 판(설정이 찍히지 않음)과 0.3.0 의 빈 설정 판
    for (const madeWith of [undefined, { category: null, targetSec: null }]) {
      const row = h.stages.save(projectId, 'PLAN', job.id, { ...samplePlan(pdfId), ...(madeWith === undefined ? {} : { madeWith }) });
      const ctx = buildContext(deps(), projectId, 'PLAN', row.id);
      expect(systemAppend(ctx)).not.toContain('## 영상 설정');
      expect(systemAppend(ctx)).not.toContain('지금은');
      expect(jobPrompt(ctx, { kind: 'REVISE', stage: 'PLAN', version: row.version })).not.toContain('지금은');
    }
  });

  test('목표 길이가 없으면 기획 작업 글은 앞과 같다', () => {
    const { projectId } = project({ category: 'LECTURE' });
    const job = jobPrompt(buildContext(deps(), projectId, 'PLAN', null), { kind: 'PLAN' });
    expect(job).not.toContain('목표 길이는');
    expect(job).toContain('구성의 초를 합하면 목표 길이가 되게 하라');
  });
});

describe('사람의 코멘트', () => {
  test('자료 목록의 그 자료 아래, 설명 전문 머리에 싣는다', () => {
    const { projectId, pdfId, briefId } = project();
    h.assets.setComment(pdfId, '3장 그래프를 꼭 써 줘');
    h.assets.setComment(briefId, '말투는 참고만');
    const lines = append(projectId, 'PLAN').split('\n');
    const material = lines.findIndex((l) => l.startsWith(`- 자료 #${pdfId} `));
    expect(lines[material + 1]).toBe('  - 사람의 코멘트: 3장 그래프를 꼭 써 줘');
    const brief = lines.indexOf('### briefs/요청.md');
    expect(lines.slice(brief, brief + 5)).toEqual(['### briefs/요청.md', '', '사람의 코멘트: 말투는 참고만', '', '# 요청']);
  });

  test('코멘트가 없으면 줄을 싣지 않는다', () => {
    const { projectId } = project();
    expect(append(projectId, 'PLAN')).not.toContain('사람의 코멘트:');
  });

  test('코멘트가 있을 때만 따르라는 규칙을 싣는다', () => {
    const { projectId, pdfId } = project();
    expect(append(projectId, 'PLAN')).not.toContain('「사람의 코멘트」');
    h.assets.setComment(pdfId, '참고만');
    expect(append(projectId, 'PLAN')).toContain('「사람의 코멘트」');
  });

  test('전문을 싣지 못한 긴 설명에도 코멘트는 싣는다', () => {
    h = harness();
    const p = h.projects.create('긴 설명');
    h.assets.writeBrief(p.id, '가.md', '가'.repeat(BRIEFS_MAX_CHARS));
    const second = h.assets.writeBrief(p.id, '나.md', '나'.repeat(100));
    h.assets.setComment(second.id, '이것이 최신이다');
    const text = append(p.id, 'PLAN');
    expect(text).toContain('briefs/나.md 를 Read 로');
    expect(text).toContain('사람의 코멘트: 이것이 최신이다');
  });

  test('자료 분석 작업 글에 그 자료의 코멘트를 싣는다', () => {
    const { projectId, pdfId } = project();
    const ctx = () => buildContext(deps(), projectId, null, null);
    expect(jobPrompt(ctx(), { kind: 'MATERIAL', asset: h.assets.get(pdfId) })).not.toContain('코멘트');
    h.assets.setComment(pdfId, '3장 그래프를 꼭 써 줘');
    const text = jobPrompt(ctx(), { kind: 'MATERIAL', asset: h.assets.get(pdfId) });
    expect(text).toContain('사람의 코멘트: 3장 그래프를 꼭 써 줘');
    expect(text).toContain(`save_material_notes(assetId: ${pdfId})`);
  });
});
