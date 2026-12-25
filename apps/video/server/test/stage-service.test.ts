import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import type { ScenesData } from '../src/api/stage-data.ts';
import type { RecordChange } from '../src/api/types.ts';
import { TransitionError } from '../src/stage/machine.ts';
import { timeScript } from '../src/stage/reading-time.ts';
import { samplePlan, tinyPdf } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

const script = timeScript([
  { id: 'intro', name: '도입', seconds: 15, narration: '안녕하세요', onScreenText: '제목' },
  { id: 'body', name: '본론', seconds: 45, narration: '본론입니다', onScreenText: '' },
]);
const scenes: ScenesData = {
  scenes: [{ no: 1, seconds: 15, visual: '로고', narration: '안녕', sources: [], shot: 'GRAPHIC', note: '', sectionId: 'intro' }],
  totalSec: 15,
};

/** 자료 하나를 분석까지 끝낸 프로젝트. */
function readyProject(): { projectId: number; assetId: number } {
  const p = h.projects.create('단계');
  h.projects.setProduction(p.id, 'SHOOT');
  const a = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
  h.assets.saveNotes(a.id, { summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
  h.jobs.finish(a.jobId!, 'DONE');
  h.assets.finishFromJob(h.jobs.find(a.jobId!)!);
  return { projectId: p.id, assetId: a.id };
}

/** 줄에 있는 작업을 끝난 것으로 닫는다(처리기 없이 단계 전이만 시험). */
function finishActive(projectId: number): void {
  for (const job of h.jobs.list({ scope: String(projectId), statuses: ['QUEUED', 'RUNNING'] })) {
    h.jobs.finish(job.id, 'DONE');
  }
}

/** 기획 작업을 접수하고 그 작업이 판을 저장한 것처럼 만든다. */
function planDraft(projectId: number, assetId: number) {
  const job = h.stages.run(projectId, 'PLAN');
  const row = h.stages.save(projectId, 'PLAN', job.id, samplePlan(assetId));
  finishActive(projectId);
  return { job, row };
}

describe('기획 시작', () => {
  test('자료 분석이 끝나기 전에는 거부한다', () => {
    h = harness();
    const p = h.projects.create('이른');
    h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    expect(() => h.stages.run(p.id, 'PLAN')).toThrow(TransitionError);
    expect(() => h.stages.run(p.id, 'PLAN')).toThrow('자료 분석이 끝나지 않았습니다');
  });

  test('분석이 끝났으면 기획 작업을 접수하고 프로젝트는 기획 단계', () => {
    h = harness();
    const { projectId } = readyProject();
    const job = h.stages.run(projectId, 'PLAN');
    expect(job).toMatchObject({ kind: 'PLAN', title: '기획 만들기', input: { stage: 'PLAN' }, status: 'QUEUED' });
    expect(h.projects.get(projectId).stage).toBe('PLAN');
    expect(() => h.stages.run(projectId, 'PLAN')).toThrow(`#${job.id}`);
  });
});

describe('판 저장', () => {
  test('1판 DRAFT 와 단계 문서(outputs/plan.v1.md)', () => {
    h = harness();
    const { projectId, assetId } = readyProject();
    const changes: RecordChange[] = [];
    h.records.subscribe((c) => changes.push(c));
    const { row } = planDraft(projectId, assetId);
    expect(row).toMatchObject({ stage: 'PLAN', version: 1, status: 'DRAFT' });
    const md = readFileSync(join(h.home, 'projects', String(projectId), 'outputs', 'plan.v1.md'), 'utf8');
    expect(md).toContain('# 기획 v1: 영상 기획');
    expect(md).toContain('a.pdf p.1');
    expect(changes).toContainEqual({ projectId, what: 'stage', stage: 'PLAN', id: row.id });
  });

  test('같은 작업의 두 번째 저장은 같은 판을 고친다', () => {
    h = harness();
    const { projectId, assetId } = readyProject();
    const job = h.stages.run(projectId, 'PLAN');
    const first = h.stages.save(projectId, 'PLAN', job.id, samplePlan(assetId, '첫'));
    const second = h.stages.save(projectId, 'PLAN', job.id, samplePlan(assetId, '고침'));
    expect(second.id).toBe(first.id);
    expect(h.stages.versions(projectId, 'PLAN')).toHaveLength(1);
    expect(readFileSync(join(h.home, 'projects', String(projectId), 'outputs', 'plan.v1.md'), 'utf8')).toContain('고침');
  });
});

describe('승인', () => {
  test('기획을 승인하면 APPROVED, 대본 작업 접수, 프로젝트는 대본 단계', () => {
    h = harness();
    const { projectId, assetId } = readyProject();
    const { row } = planDraft(projectId, assetId);
    const { version, next } = h.stages.approve(projectId, 'PLAN', row.id);
    expect(version.status).toBe('APPROVED');
    expect(next).toMatchObject({ kind: 'SCRIPT', title: '대본 만들기', input: { stage: 'SCRIPT' } });
    expect(h.projects.get(projectId).stage).toBe('SCRIPT');
  });

  test('대본 승인 -> 장면 접수, 장면 승인 -> 완료', () => {
    h = harness();
    const { projectId, assetId } = readyProject();
    const { row } = planDraft(projectId, assetId);
    const scriptJob = h.stages.approve(projectId, 'PLAN', row.id).next!;
    const s = h.stages.save(projectId, 'SCRIPT', scriptJob.id, script);
    finishActive(projectId);
    const scenesJob = h.stages.approve(projectId, 'SCRIPT', s.id).next!;
    expect(scenesJob.kind).toBe('SCENES');
    const sc = h.stages.save(projectId, 'SCENES', scenesJob.id, scenes);
    finishActive(projectId);
    expect(h.stages.approve(projectId, 'SCENES', sc.id).next).toBeNull();
    expect(h.projects.get(projectId).stage).toBe('DONE');
    expect(existsSync(join(h.home, 'projects', String(projectId), 'outputs', 'scenes.v1.md'))).toBe(true);
  });
});

describe('피드백과 다시 하기', () => {
  test('피드백(전체 글 + 항목 코멘트)을 판에 남기고 다시 하기를 접수한다', () => {
    h = harness();
    const { projectId, assetId } = readyProject();
    const { row } = planDraft(projectId, assetId);
    const job = h.stages.feedback(projectId, 'PLAN', row.id, {
      text: '더 짧게',
      comments: [
        { item: 'section:intro', text: '도입을 5초로' },
        { item: 'meta:tone', text: '  ' },
      ],
    });
    expect(job).toMatchObject({ kind: 'REVISE', title: '피드백 반영: 기획 v1 피드백', input: { stage: 'PLAN', versionId: row.id } });
    expect(h.stages.version(row.id).feedback).toMatchObject({
      text: '더 짧게',
      comments: [{ item: 'section:intro', text: '도입을 5초로' }],
    });
  });

  test('다시 하기가 저장하면 새 판 DRAFT, 앞 판 SUPERSEDED', () => {
    h = harness();
    const { projectId, assetId } = readyProject();
    const { row } = planDraft(projectId, assetId);
    const revise = h.stages.feedback(projectId, 'PLAN', row.id, { text: '고쳐', comments: [] });
    const v2 = h.stages.save(projectId, 'PLAN', revise.id, samplePlan(assetId, '2판'));
    expect(v2).toMatchObject({ version: 2, status: 'DRAFT' });
    expect(h.stages.version(row.id).status).toBe('SUPERSEDED');
    expect(h.stages.current(projectId, 'PLAN')!.id).toBe(v2.id);
  });

  test('이전 단계를 다시 고치면 뒤 단계 판은 STALE, 이전 단계를 승인하면 뒤 단계를 다시 만든다', () => {
    h = harness();
    const { projectId, assetId } = readyProject();
    const { row } = planDraft(projectId, assetId);
    const scriptJob = h.stages.approve(projectId, 'PLAN', row.id).next!;
    const s1 = h.stages.save(projectId, 'SCRIPT', scriptJob.id, script);
    finishActive(projectId);
    h.stages.approve(projectId, 'SCRIPT', s1.id);
    finishActive(projectId);
    // 승인한 기획에 피드백 -> 새 기획 판
    const revise = h.stages.feedback(projectId, 'PLAN', row.id, { text: '방향 바꾸기', comments: [] });
    const v2 = h.stages.save(projectId, 'PLAN', revise.id, samplePlan(assetId, '새 방향'));
    finishActive(projectId);
    expect(h.stages.version(s1.id).status).toBe('STALE');
    expect(h.projects.get(projectId).stage).toBe('PLAN');
    // STALE 대본은 승인할 수 없다
    expect(() => h.stages.approve(projectId, 'SCRIPT', s1.id)).toThrow(TransitionError);
    // 새 기획을 승인하면 대본 작업이 다시 접수되고, 새 대본 판이 STALE 판을 SUPERSEDED 로
    const again = h.stages.approve(projectId, 'PLAN', v2.id).next!;
    const s2 = h.stages.save(projectId, 'SCRIPT', again.id, script);
    expect(s2.version).toBe(2);
    expect(h.stages.version(s1.id).status).toBe('SUPERSEDED');
  });

  test('비었거나 없는 항목에 단 코멘트는 거부한다', () => {
    h = harness();
    const { projectId, assetId } = readyProject();
    const { row } = planDraft(projectId, assetId);
    expect(() => h.stages.feedback(projectId, 'PLAN', row.id, { text: ' ', comments: [] })).toThrow('하나 이상');
    expect(() => h.stages.feedback(projectId, 'PLAN', row.id, { text: '', comments: [{ item: 'section:nope', text: 'x' }] })).toThrow(
      '없는 항목',
    );
  });
});

describe('질문', () => {
  test('질문을 남기고(같은 글은 하나로) 답하면 ANSWERED', () => {
    h = harness();
    const { projectId } = readyProject();
    const job = h.stages.run(projectId, 'PLAN');
    const q = h.stages.ask(projectId, 'PLAN', job.id, '대상 나이는?', '말투를 정하려고');
    expect(h.stages.ask(projectId, 'PLAN', job.id, '대상 나이는?', '다시').id).toBe(q.id);
    expect(q).toMatchObject({ status: 'OPEN', answer: null, jobId: job.id });
    expect(h.projects.list()[0]!.openQuestions).toBe(1);
    const answered = h.stages.answer(projectId, q.id, '20대');
    expect(answered).toMatchObject({ status: 'ANSWERED', answer: '20대' });
    expect(answered.answeredAt).not.toBeNull();
    expect(h.projects.list()[0]!.openQuestions).toBe(0);
    // 답한 질문을 다시 물으면 새로 열지 않고 답한 것을 돌려준다
    expect(h.stages.ask(projectId, 'PLAN', job.id, '대상 나이는?', '또')).toMatchObject({ id: q.id, status: 'ANSWERED' });
    expect(h.projects.list()[0]!.openQuestions).toBe(0);
    expect(() => h.stages.answer(projectId, q.id, ' ')).toThrow('답을 넣으세요');
    expect(() => h.stages.answer(projectId + 1, q.id, '다른 프로젝트')).toThrow('찾을 수 없습니다');
  });
});
