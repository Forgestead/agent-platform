import type { LectureProgress, ProjectSummary } from '@api/types.ts';
import { describe, expect, test } from 'bun:test';

import { entryFlow, entryScreen, flowChoices, lockNotice, steps } from '../src/lib/flow.ts';

const NONE: LectureProgress = {
  episodes: 0,
  videos: 0,
  uploaded: 0,
  published: 0,
  failed: 0,
  uploadFailed: 0,
  topicsWaiting: false,
  scriptsWaiting: 0,
};
const LOCKED = {
  plan: '자료나 설명을 업로드하면 열립니다.',
  script: '기획을 승인하면 열립니다.',
  scenes: '대본을 승인하면 열립니다.',
  finish: '장면을 승인하면 열립니다.',
  topics: '노트를 업로드하면 열립니다.',
  lecture: '주제를 나누면 열립니다.',
  upload: '영상이 하나 이상 완성되면 열립니다.',
};
const OPEN = { plan: null, script: null, scenes: null, finish: null, topics: null, lecture: null, upload: null };

function project(patch: Partial<ProjectSummary>): ProjectSummary {
  return {
    category: null,
    materials: { total: 0, analyzing: 0, failed: 0 },
    briefs: 0,
    stages: { PLAN: null, SCRIPT: null, SCENES: null },
    lecture: NONE,
    locks: LOCKED,
    activeJob: null,
    ...patch,
  } as ProjectSummary;
}

const V1 = { version: 1, status: 'APPROVED' } as const;

describe('단계 표시', () => {
  test('빈 프로젝트는 자료가 지금 할 일이고 나머지는 잠긴다', () => {
    const list = steps(project({}), 'video');
    expect(list.map((s) => s.state)).toEqual(['cur', 'locked', 'locked', 'locked', 'locked']);
    expect(entryScreen(project({}))).toBe('materials');
    // 안내는 처음 막힌 단계 하나만
    expect(lockNotice(list)).toBe('「기획」 단계는 자료나 설명을 업로드하면 열립니다.');
  });

  test('검토를 기다리는 단계로 들어간다. 끝난 단계는 버전을 적는다', () => {
    const p = project({
      briefs: 1,
      stages: { PLAN: V1, SCRIPT: { version: 2, status: 'DRAFT' }, SCENES: null },
      locks: { ...LOCKED, plan: null, script: null },
    });
    expect(steps(p, 'video').map((s) => [s.state, s.note])).toEqual([
      ['done', '1개'],
      ['done', 'v1 승인'],
      ['wait', '검토 대기'],
      ['locked', '잠김'],
      ['locked', '잠김'],
    ]);
    expect(entryScreen(p)).toBe('script');
  });

  test('모두 끝난 프로젝트는 마지막 단계로 들어간다', () => {
    const p = project({ briefs: 1, stages: { PLAN: V1, SCRIPT: V1, SCENES: V1 }, locks: OPEN });
    expect(steps(p, 'video').every((s) => s.state === 'done')).toBe(true);
    expect(entryScreen(p)).toBe('finish');
  });
});

describe('강의 흐름', () => {
  const lecture = (l: Partial<LectureProgress>, patch: Partial<ProjectSummary> = {}) =>
    project({ category: 'LECTURE', briefs: 1, locks: OPEN, lecture: { ...NONE, ...l }, ...patch });
  const at = (p: ProjectSummary, screen: string) => {
    const s = steps(p, 'lecture').find((x) => x.screen === screen)!;
    return [s.state, s.note];
  };

  test('노트가 없으면 자료가 있어도 시작할 수 없다고 적는다', () => {
    const p = project({ category: 'LECTURE', materials: { total: 1, analyzing: 0, failed: 0 } as ProjectSummary['materials'] });
    expect(at(p, 'materials')).toEqual(['cur', '노트 필요']);
  });

  test('편의 진행을 수로 적고, 만드는 중과 실패를 구분한다', () => {
    expect(at(lecture({ episodes: 5, videos: 2 }), 'lecture')).toEqual(['cur', '2/5편 완성']);
    const running = { id: 1, kind: 'RENDER', status: 'RUNNING' } as const;
    expect(at(lecture({ episodes: 5, videos: 2 }, { activeJob: running }), 'lecture')).toEqual(['run', '2/5편 만드는 중']);
    expect(at(lecture({ episodes: 5, videos: 2, failed: 1 }), 'lecture')).toEqual(['err', '실패 1편']);
    expect(at(lecture({ episodes: 2, videos: 2, uploadFailed: 1 }), 'upload')).toEqual(['err', '실패 1편']);
    expect(at(lecture({ episodes: 2, videos: 2, uploaded: 2, published: 1 }), 'upload')).toEqual(['wait', '공개 전 1편']);
    expect(at(lecture({ episodes: 2, videos: 2, uploaded: 2, published: 2 }), 'upload')).toEqual(['done', '2/2편']);
  });
});

describe('두 흐름', () => {
  test('보통은 분류에 맞는 흐름 하나뿐이다', () => {
    expect(flowChoices(project({}), 'materials')).toEqual(['video']);
    expect(flowChoices(project({ category: 'LECTURE' }), 'materials')).toEqual(['lecture']);
  });

  test('분류와 다른 흐름에 만든 것이 있으면 찾을 수 있게 둘 다 보인다', () => {
    const p = project({ category: 'LECTURE', stages: { PLAN: V1, SCRIPT: null, SCENES: null } });
    expect(entryFlow(p)).toBe('video');
    expect(flowChoices(p, 'plan')).toEqual(['lecture', 'video']);
  });
});
