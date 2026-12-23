/**
 * 화면 주소 — 서버(화면 앱 첫 문서를 내줄 주소)와 화면 앱(주소로 화면 고르기)이 함께 쓴다. 아무것도 가져오지 않는다.
 *
 * | 주소 | 화면 |
 * |---|---|
 * | `/` | ① 프로젝트 보드 |
 * | `/settings` | 설정(Google 목소리 키, 유튜브 연결) |
 * | `/projects/<id>/materials` | ② 자료 |
 * | `/projects/<id>/plan` | ③ 기획 |
 * | `/projects/<id>/script` | ④ 대본 |
 * | `/projects/<id>/scenes` | ⑤ 장면 |
 * | `/projects/<id>/finish` | ⑥ 마무리(완료 요약, 내보내기 모음, 준비 목록) |
 * | `/projects/<id>/lecture` | 강의 영상(노트 -> 편 -> 영상 -> 유튜브, 올린 영상 관리) |
 */

export const PROJECT_SCREENS = ['materials', 'plan', 'script', 'scenes', 'finish', 'lecture'] as const;
export type ProjectScreen = (typeof PROJECT_SCREENS)[number];

/**
 * 위 막대 탭의 화면(Alt+2~5). 마무리는 탭이 아니다: 위 막대는 폭별 규칙이 탭 다섯 개에 맞춰져 있어, 장면을 승인하면 옮겨
 * 가고 장면 화면과 보드 카드에서 들어간다(Alt+6). 강의 영상(Alt+7)은 강의 프로젝트에만 탭으로 둔다(`web/src/shell/TopBar.tsx`).
 */
export const TAB_SCREENS = ['materials', 'plan', 'script', 'scenes'] as const satisfies readonly ProjectScreen[];

export type ScreenRoute =
  { readonly screen: 'board' } | { readonly screen: 'settings' } | { readonly screen: ProjectScreen; readonly projectId: number };

export const PROJECT_SCREEN_LABELS: Readonly<Record<ProjectScreen, string>> = {
  materials: '자료',
  plan: '기획',
  script: '대본',
  scenes: '장면',
  finish: '마무리',
  lecture: '강의 영상',
};

/** 프로젝트 화면이면 그 프로젝트 id, 보드와 설정이면 null. */
export function projectIdOf(route: ScreenRoute): number | null {
  return 'projectId' in route ? route.projectId : null;
}

export function screenPath(route: ScreenRoute): string {
  if (route.screen === 'board') {
    return '/';
  }
  if (route.screen === 'settings') {
    return '/settings';
  }
  return `/projects/${route.projectId}/${route.screen}`;
}

/** 주소의 경로가 화면이면 그 화면, 아니면 null. */
export function parseScreen(pathname: string): ScreenRoute | null {
  if (pathname === '/' || pathname === '') {
    return { screen: 'board' };
  }
  if (pathname === '/settings' || pathname === '/settings/') {
    return { screen: 'settings' };
  }
  const m = /^\/projects\/(\d{1,9})\/([a-z]+)\/?$/.exec(pathname);
  if (m === null) {
    return null;
  }
  const screen = m[2] as ProjectScreen;
  return PROJECT_SCREENS.includes(screen) ? { screen, projectId: Number(m[1]) } : null;
}
