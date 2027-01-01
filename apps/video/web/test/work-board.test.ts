import type { ProjectSummary } from '@api/types.ts';
import { describe, expect, test } from 'bun:test';

import { workRoute } from '../src/lib/work-board.ts';

const project = (id: number) => ({ id }) as ProjectSummary;

describe('상단 탭 「작업 보드」가 여는 화면', () => {
  const list = [project(3), project(1)];

  test('마지막에 보던 프로젝트 화면으로 돌아간다', () => {
    expect(workRoute('/projects/1/script', list)).toEqual({ screen: 'script', projectId: 1 });
  });

  test('목록을 읽기 전에는 저장된 화면을 믿는다', () => {
    expect(workRoute('/projects/1/script', null)).toEqual({ screen: 'script', projectId: 1 });
  });

  test('삭제됐거나 연 적이 없거나 저장된 글이 화면이 아니면 최근 프로젝트의 재생목록', () => {
    const first = { screen: 'playlist', projectId: 3 } as const;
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
