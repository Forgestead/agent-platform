/**
 * 화면 주소 — 서버(화면 앱 첫 문서를 내줄 주소)와 화면 앱(주소로 화면 고르기)이 함께 쓴다. 아무것도 가져오지 않는다.
 *
 * | 주소 | 화면 |
 * |---|---|
 * | `/` | ① 프로젝트 목록 |
 * | `/settings` | 설정. `#s=auto` 자동 진행, `#s=voice` AI 목소리, `#s=youtube` 유튜브 |
 * | `/projects/<id>/materials` | ② 자료 |
 * | `/projects/<id>/plan` | ③ 기획 |
 * | `/projects/<id>/script` | ④ 대본 |
 * | `/projects/<id>/scenes` | ⑤ 장면(직접 촬영을 고르면) |
 * | `/projects/<id>/finish` | 제작: 「AI 제작」과 「직접 촬영」 고르기, 영상 만들기, 완성 파일 넣기, 내보내기와 준비 목록 |
 * | `/projects/<id>/topics` | 강의: 주제 나누기 |
 * | `/projects/<id>/lecture` | 강의: 제작(편마다 대본, 화면, 영상) |
 * | `/projects/<id>/publish` | 공개 준비: 썸네일, 제목, 설명, 태그를 고르고 업로드 |
 * | `/projects/<id>/upload` | 유튜브 업로드와 공개 |
 * | `/channel` | 채널(업로드한 영상 모두) |
 */

export const PROJECT_SCREENS = ['materials', 'plan', 'script', 'scenes', 'finish', 'topics', 'lecture', 'publish', 'upload'] as const;
export type ProjectScreen = (typeof PROJECT_SCREENS)[number];

/**
 * 프로젝트의 두 갈래. 영상 하나(`video`)는 기획과 대본을 거치고, 노트를 여러 편으로 나누는 영상(`lecture`)은 주제 나누기를
 * 거친다. 자료, 제작, 공개 준비, 업로드는 같은 단계다(제작은 화면만 다르다). 어느 갈래를 보일지는 `flow.ts` 가 정한다.
 */
export const FLOWS = {
  video: ['materials', 'plan', 'script', 'scenes', 'finish', 'publish', 'upload'],
  lecture: ['materials', 'topics', 'lecture', 'publish', 'upload'],
} as const satisfies Readonly<Record<string, readonly ProjectScreen[]>>;
export type FlowName = keyof typeof FLOWS;

/** 프로젝트 밖의 화면(Alt+1~3). 프로젝트 목록과 채널은 상단바의 탭이고 설정은 오른쪽 톱니바퀴다. 탭 「작업 보드」(Alt+W)는 프로젝트 안의 화면이라 여기에 없다. 프로젝트의 단계는 화면 안에 둔다(`web/src/shell/ProjectHead.tsx`). */
export const TOP_SCREENS = ['board', 'channel', 'settings'] as const;
export type TopScreen = (typeof TOP_SCREENS)[number];

export type ScreenRoute = { readonly screen: TopScreen } | { readonly screen: ProjectScreen; readonly projectId: number };

export const PROJECT_SCREEN_LABELS: Readonly<Record<ProjectScreen, string>> = {
  materials: '자료',
  plan: '기획',
  script: '대본',
  scenes: '장면',
  finish: '제작',
  topics: '주제 나누기',
  lecture: '제작',
  publish: '공개 준비',
  upload: '업로드',
};

/** 강의 작업의 결과를 보는 화면. */
export const LECTURE_JOB_SCREENS: Readonly<Record<string, ProjectScreen>> = {
  TOPICS: 'topics',
  EPISODE: 'lecture',
  CHECK: 'lecture',
  REVIEW: 'lecture',
  RENDER: 'lecture',
  PUBLISH: 'publish',
  SHORT: 'publish',
  UPLOAD: 'upload',
};

/** 프로젝트 화면이면 그 프로젝트 id, 보드, 채널, 설정이면 null. */
export function projectIdOf(route: ScreenRoute): number | null {
  return 'projectId' in route ? route.projectId : null;
}

export function screenPath(route: ScreenRoute): string {
  if (route.screen === 'board') {
    return '/';
  }
  if (!('projectId' in route)) {
    return `/${route.screen}`;
  }
  return `/projects/${route.projectId}/${route.screen}`;
}

/** 주소의 경로가 화면이면 그 화면, 아니면 null. */
export function parseScreen(pathname: string): ScreenRoute | null {
  if (pathname === '/' || pathname === '') {
    return { screen: 'board' };
  }
  const top = /^\/(channel|settings)\/?$/.exec(pathname);
  if (top !== null) {
    return { screen: top[1] as TopScreen };
  }
  const m = /^\/projects\/(\d{1,9})\/([a-z]+)\/?$/.exec(pathname);
  if (m === null) {
    return null;
  }
  const screen = m[2] as ProjectScreen;
  return PROJECT_SCREENS.includes(screen) ? { screen, projectId: Number(m[1]) } : null;
}
