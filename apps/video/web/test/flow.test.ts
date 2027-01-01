import { entryStep, lockNotice, planning, steps } from '@api/flow.ts';
import type { ProjectSummary } from '@api/types.ts';
import type { VideoState } from '@api/video-steps.ts';
import { describe, expect, test } from 'bun:test';

const LOCKED = {
  plan: '자료나 설명을 업로드하면 열립니다.',
  script: '기획을 승인하면 열립니다.',
  scenes: '대본을 승인하면 열립니다.',
  finish: '대본을 승인하면 열립니다.',
};
const OPEN = { plan: null, script: null, scenes: null, finish: null };

function project(patch: Partial<ProjectSummary>): ProjectSummary {
  return {
    id: 1,
    category: null,
    materials: { total: 0, analyzing: 0, failed: 0 },
    briefs: 0,
    openQuestions: 0,
    stages: { PLAN: null, SCRIPT: null, SCENES: null },
    locks: LOCKED,
    script: null,
    activeJob: null,
    production: null,
    closed: false,
    ...patch,
  } as ProjectSummary;
}

const V1 = { version: 1, status: 'APPROVED' } as const;
const VIDEO: VideoState = {
  id: 7,
  title: '영상',
  source: 'SCRIPT',
  status: 'RENDERED',
  failedStep: null,
  waits: null,
  hasScript: true,
  ownVideo: false,
  videoSec: 60,
  kit: false,
  shortMaking: false,
  privacy: null,
  scheduled: false,
};

describe('기획부터 만드는 영상의 단계', () => {
  test('빈 프로젝트는 자료가 지금 할 일이고 나머지는 잠긴다', () => {
    const list = steps(project({}));
    expect(list.map((s) => s.state)).toEqual(['cur', 'locked', 'locked', 'locked', 'locked', 'locked']);
    expect(entryStep(project({})).key).toBe('materials');
    // 안내는 처음 막힌 단계 하나만
    expect(lockNotice(list)).toBe('「기획」 단계는 자료나 설명을 업로드하면 열립니다.');
  });

  test('기획을 시작하기 전에는 자료가 있어도 이 흐름이 아니다', () => {
    expect(planning(project({ briefs: 1 }))).toBe(false);
    expect(planning(project({ stages: { PLAN: V1, SCRIPT: null, SCENES: null } }))).toBe(true);
    expect(planning(project({ activeJob: { id: 1, kind: 'PLAN', status: 'QUEUED' } as ProjectSummary['activeJob'] }))).toBe(true);
  });

  test('검토를 기다리는 단계로 들어간다. 끝난 단계는 버전을 적는다', () => {
    const p = project({
      briefs: 1,
      stages: { PLAN: V1, SCRIPT: { version: 2, status: 'DRAFT' }, SCENES: null },
      locks: { ...LOCKED, plan: null, script: null },
    });
    expect(steps(p).map((s) => [s.state, s.note])).toEqual([
      ['done', '1개'],
      ['done', 'v1 승인'],
      ['wait', '검토 대기'],
      ['locked', '잠김'],
      ['locked', '잠김'],
      ['locked', '잠김'],
    ]);
    expect(entryStep(p).key).toBe('script');
  });

  const approved = { briefs: 1, stages: { PLAN: V1, SCRIPT: V1, SCENES: null }, locks: OPEN };
  const last = (p: ProjectSummary) =>
    steps(p)
      .slice(-3)
      .map((s) => [s.label, s.state, s.note]);

  test('대본을 승인하면 제작 방식을 고르고, 장면은 직접 촬영일 때만 거친다', () => {
    const p = project(approved);
    expect(last(p)).toEqual([
      ['제작', 'wait', '방식 선택'],
      ['공개 준비', 'locked', '잠김'],
      ['업로드', 'locked', '잠김'],
    ]);
    expect(entryStep(p).key).toBe('finish');
    const shoot = project({ ...approved, production: 'SHOOT', stages: { PLAN: V1, SCRIPT: V1, SCENES: V1 } });
    expect(steps(shoot).map((s) => s.label)).toEqual(['자료', '기획', '대본', '장면', '제작', '공개 준비', '업로드']);
    expect(last(shoot)[0]).toEqual(['제작', 'cur', '완성 파일 필요']);
  });

  test('영상이 생기면 그 영상의 공개 준비로, 공개하면 모두 끝난 것이다', () => {
    const made = (patch: Partial<VideoState>) => project({ ...approved, production: 'AI', script: { ...VIDEO, ...patch } });
    expect(last(made({}))).toEqual([
      ['제작', 'done', '영상 완성'],
      ['공개 준비', 'cur', '시작 전'],
      ['업로드', 'locked', '잠김'],
    ]);
    expect(entryStep(made({})).route).toEqual({ screen: 'video', projectId: 1, episodeId: 7, step: 'publish' });
    expect(last(made({ kit: true }))[1]).toEqual(['공개 준비', 'wait', '확인할 일']);
    expect(last(made({ status: 'UPLOADED', privacy: 'private' }))[2]).toEqual(['업로드', 'wait', '공개 전']);
    expect(steps(made({ status: 'UPLOADED', privacy: 'public' })).every((s) => s.state === 'done')).toBe(true);
  });

  test('업로드하지 않고 마친 영상은 모두 끝난 것이고 제작으로 들어간다', () => {
    const p = project({ ...approved, production: 'AI', closed: true, script: VIDEO });
    expect(steps(p).every((s) => s.state === 'done')).toBe(true);
    expect(entryStep(p).key).toBe('finish');
  });
});
