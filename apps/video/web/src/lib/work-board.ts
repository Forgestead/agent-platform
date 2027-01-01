import { entryScreen } from '@api/flow.ts';
import { parseScreen, type ScreenRoute } from '@api/screens.ts';
import type { ProjectSummary } from '@api/types.ts';

/**
 * 상단 탭 「작업 보드」가 여는 화면(순수 함수, `test/work-board.test.ts`): 마지막에 보던 프로젝트 화면. 연 적이 없거나 그 프로젝트가
 * 삭제됐으면 목록의 첫 프로젝트(가장 최근에 만든 것)에서 지금 할 단계. 프로젝트가 없으면 null 이고 탭을 두지 않는다.
 * 목록을 아직 읽지 못했으면(null) 저장된 화면을 믿는다.
 */
export function workRoute(last: string | null, projects: readonly ProjectSummary[] | null): ScreenRoute | null {
  const saved = last === null ? null : parseScreen(last);
  if (saved !== null && 'projectId' in saved && (projects === null || projects.some((p) => p.id === saved.projectId))) {
    return saved;
  }
  const first = projects?.[0];
  return first === undefined ? null : { screen: entryScreen(first), projectId: first.id };
}
