/**
 * 화면 주소 — 서버(화면 앱 첫 문서를 내줄 주소)와 화면 앱(주소로 화면 고르기)이 함께 쓴다. 아무것도 가져오지 않는다.
 *
 * | 주소 | 화면 |
 * |---|---|
 * | `/` | ① 프로젝트 보드 |
 * | `/projects/<id>/materials` | ② 자료 |
 * | `/projects/<id>/plan` | ③ 기획 |
 * | `/projects/<id>/script` | ④ 대본 |
 * | `/projects/<id>/scenes` | ⑤ 장면 |
 */

export const PROJECT_SCREENS = ['materials', 'plan', 'script', 'scenes'] as const;
export type ProjectScreen = (typeof PROJECT_SCREENS)[number];

export type ScreenRoute = { readonly screen: 'board' } | { readonly screen: ProjectScreen; readonly projectId: number };

export const PROJECT_SCREEN_LABELS: Readonly<Record<ProjectScreen, string>> = {
  materials: '자료',
  plan: '기획',
  script: '대본',
  scenes: '장면',
};

export function screenPath(route: ScreenRoute): string {
  return route.screen === 'board' ? '/' : `/projects/${route.projectId}/${route.screen}`;
}

/** 주소의 경로가 화면이면 그 화면, 아니면 null. */
export function parseScreen(pathname: string): ScreenRoute | null {
  if (pathname === '/' || pathname === '') {
    return { screen: 'board' };
  }
  const m = /^\/projects\/(\d{1,9})\/([a-z]+)\/?$/.exec(pathname);
  if (m === null) {
    return null;
  }
  const screen = m[2] as ProjectScreen;
  return PROJECT_SCREENS.includes(screen) ? { screen, projectId: Number(m[1]) } : null;
}
