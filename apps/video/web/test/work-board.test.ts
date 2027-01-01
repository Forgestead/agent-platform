import { entryScreen } from '@api/flow.ts';
import type { ProjectSummary } from '@api/types.ts';
import { describe, expect, test } from 'bun:test';

import { workRoute } from '../src/lib/work-board.ts';

function project(id: number): ProjectSummary {
  const locks = { plan: null, script: null, scenes: null, finish: null, topics: null, lecture: null, publish: null, upload: null };
  return {
    id,
    category: null,
    materials: { total: 0, analyzing: 0, failed: 0 },
    briefs: 0,
    stages: { PLAN: null, SCRIPT: null, SCENES: null },
    lecture: { episodes: 0, split: 0, videos: 0, uploaded: 0, published: 0, scheduled: 0, failed: 0, uploadFailed: 0 },
    locks,
    activeJob: null,
    production: null,
    closed: false,
  } as unknown as ProjectSummary;
}

describe('상단 탭 「작업 보드」가 여는 화면', () => {
  const list = [project(3), project(1)];

  test('마지막에 보던 프로젝트 화면으로 돌아간다', () => {
    expect(workRoute('/projects/1/script', list)).toEqual({ screen: 'script', projectId: 1 });
  });

  test('목록을 읽기 전에는 저장된 화면을 믿는다', () => {
    expect(workRoute('/projects/1/script', null)).toEqual({ screen: 'script', projectId: 1 });
  });

  test('삭제됐거나 연 적이 없거나 저장된 글이 화면이 아니면 최근 프로젝트의 지금 단계', () => {
    const first = { screen: entryScreen(list[0]!), projectId: 3 };
    for (const last of ['/projects/2/script', null, '/channel', '엉뚱한 글']) {
      expect(workRoute(last, list)).toEqual(first);
    }
  });

  test('프로젝트가 없으면 탭을 두지 않는다', () => {
    expect(workRoute(null, [])).toBeNull();
    expect(workRoute('/projects/1/script', [])).toBeNull();
    expect(workRoute(null, null)).toBeNull();
  });
});
