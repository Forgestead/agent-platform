import { entryFlow, entryScreen, flowChoices, lockNotice, steps } from '@api/flow.ts';
import type { LectureProgress, ProjectSummary } from '@api/types.ts';
import { describe, expect, test } from 'bun:test';

const NONE: LectureProgress = {
  episodes: 0,
  split: 0,
  videos: 0,
  uploaded: 0,
  published: 0,
  scheduled: 0,
  failed: 0,
  uploadFailed: 0,
  topicsWaiting: false,
  scriptsWaiting: 0,
  checksWaiting: 0,
  kitsWaiting: 0,
  kitsFailed: 0,
};
const LOCKED = {
  plan: '자료나 설명을 업로드하면 열립니다.',
  script: '기획을 승인하면 열립니다.',
  scenes: '대본을 승인하면 열립니다.',
  finish: '대본을 승인하면 열립니다.',
  topics: '노트를 업로드하면 열립니다.',
  lecture: '주제를 나누면 열립니다.',
  publish: '영상이 하나 이상 완성되면 열립니다.',
  upload: '영상이 하나 이상 완성되면 열립니다.',
};
const OPEN = { plan: null, script: null, scenes: null, finish: null, topics: null, lecture: null, publish: null, upload: null };

function project(patch: Partial<ProjectSummary>): ProjectSummary {
  return {
    category: null,
    materials: { total: 0, analyzing: 0, failed: 0 },
    briefs: 0,
    stages: { PLAN: null, SCRIPT: null, SCENES: null },
    lecture: NONE,
    locks: LOCKED,
    activeJob: null,
    production: null,
    closed: false,
    ...patch,
  } as ProjectSummary;
}

const V1 = { version: 1, status: 'APPROVED' } as const;

describe('단계 표시', () => {
  test('빈 프로젝트는 자료가 지금 할 일이고 나머지는 잠긴다', () => {
    const list = steps(project({}), 'video');
    expect(list.map((s) => s.state)).toEqual(['cur', 'locked', 'locked', 'locked', 'locked', 'locked']);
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
      ['locked', '잠김'],
    ]);
    expect(entryScreen(p)).toBe('script');
  });

  const approved = {
    briefs: 1,
    stages: { PLAN: V1, SCRIPT: V1, SCENES: null },
    locks: { ...OPEN, publish: '영상 필요', upload: '영상 필요' },
  };
  const last = (p: ProjectSummary) =>
    steps(p, 'video')
      .slice(-3)
      .map((s) => [s.label, s.state, s.note]);

  test('대본을 승인하면 제작 방식을 고르고, 장면은 직접 촬영일 때만 거친다', () => {
    const p = project(approved);
    expect(last(p)).toEqual([
      ['제작', 'wait', '방식 선택'],
      ['공개 준비', 'locked', '잠김'],
      ['업로드', 'locked', '잠김'],
    ]);
    expect(entryScreen(p)).toBe('finish');
    const shoot = project({ ...approved, production: 'SHOOT', stages: { PLAN: V1, SCRIPT: V1, SCENES: V1 } });
    expect(steps(shoot, 'video').map((s) => s.label)).toEqual(['자료', '기획', '대본', '장면', '제작', '공개 준비', '업로드']);
    expect(last(shoot)[0]).toEqual(['제작', 'cur', '완성 파일 필요']);
  });

  test('영상이 생기면 공개 준비로, 공개하면 모두 끝난 것이다', () => {
    const one = { ...NONE, episodes: 1, videos: 1 };
    const made = project({ ...approved, locks: OPEN, production: 'AI', lecture: one });
    expect(last(made)).toEqual([
      ['제작', 'done', '영상 완성'],
      ['공개 준비', 'cur', '시작 전'],
      ['업로드', 'idle', '업로드 전'],
    ]);
    expect(entryScreen(made)).toBe('publish');
    const at = (l: Partial<LectureProgress>) => last({ ...made, lecture: { ...one, ...l } })[1];
    expect(at({ kitsWaiting: 1 })).toEqual(['공개 준비', 'wait', '확인할 일']);
    expect(at({ kitsFailed: 1 })).toEqual(['공개 준비', 'err', '실패']);
    const uploaded = { ...made, lecture: { ...one, uploaded: 1 } };
    expect(last(uploaded)[2]).toEqual(['업로드', 'wait', '공개 전']);
    expect(steps({ ...made, lecture: { ...one, uploaded: 1, scheduled: 1 } }, 'video').at(-1)).toMatchObject({
      state: 'done',
      note: '공개 예약',
    });
    expect(steps({ ...made, lecture: { ...one, uploaded: 1, published: 1 } }, 'video').every((s) => s.state === 'done')).toBe(true);
  });

  test('업로드하지 않고 마친 프로젝트는 모두 끝난 것이고 제작으로 들어간다', () => {
    const p = project({ ...approved, production: 'AI', closed: true });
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
    expect(at(lecture({ episodes: 5, split: 5, videos: 2 }), 'lecture')).toEqual(['cur', '2/5편 완성']);
    const running = { id: 1, kind: 'RENDER', status: 'RUNNING' } as const;
    expect(at(lecture({ episodes: 5, split: 5, videos: 2 }, { activeJob: running }), 'lecture')).toEqual(['run', '2/5편 만드는 중']);
    expect(at(lecture({ episodes: 5, split: 5, videos: 2, failed: 1 }), 'lecture')).toEqual(['err', '실패 1편']);
    expect(at(lecture({ episodes: 2, split: 2, videos: 2, uploadFailed: 1 }), 'upload')).toEqual(['err', '실패 1편']);
    expect(at(lecture({ episodes: 2, split: 2, videos: 2, uploaded: 2, published: 1 }), 'upload')).toEqual(['wait', '공개 전 1편']);
    expect(at(lecture({ episodes: 2, split: 2, videos: 2, uploaded: 2, published: 2 }), 'upload')).toEqual(['done', '2/2편']);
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
