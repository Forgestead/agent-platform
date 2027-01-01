/**
 * 화면 주소 — 서버(화면 앱 첫 문서를 내줄 주소)와 화면 앱(주소로 화면 고르기)이 함께 쓴다. 아무것도 가져오지 않는다.
 *
 * | 주소 | 화면 |
 * |---|---|
 * | `/` | 프로젝트 목록(프로젝트 하나가 유튜브 재생목록 하나) |
 * | `/settings` | 설정. `#s=auto` 자동 진행, `#s=voice` AI 목소리, `#s=youtube` 유튜브 |
 * | `/channel` | 채널(업로드한 영상 모두) |
 * | `/projects/<id>/playlist` | 재생목록: 묶음과 영상, 영상 추가 |
 * | `/projects/<id>/materials` | 자료 |
 * | `/projects/<id>/videos/<영상>/<단계>` | 영상 하나의 단계(`VIDEO_STEPS`) |
 * | `/projects/<id>/plan`, `script`, `scenes`, `finish` | 기획부터 검토하며 만드는 영상(프로젝트에 하나): 기획, 대본, 장면, 제작 |
 *
 * 옛 주소(`topics`, `lecture`, `publish`, `upload`)는 재생목록으로 연다(알림과 즐겨찾기에 남아 있다).
 */

export const PROJECT_SCREENS = ['playlist', 'materials', 'plan', 'script', 'scenes', 'finish'] as const;
export type ProjectScreen = (typeof PROJECT_SCREENS)[number];

/** 영상 하나의 단계. */
export const VIDEO_STEPS = ['topic', 'script', 'making', 'publish', 'upload'] as const;
export type VideoStep = (typeof VIDEO_STEPS)[number];

export const VIDEO_STEP_LABELS: Readonly<Record<VideoStep, string>> = {
  topic: '주제',
  script: '대본',
  making: '제작',
  publish: '공개 준비',
  upload: '업로드',
};

/** 프로젝트 밖의 화면(Alt+1~3). 프로젝트 목록과 채널은 상단바의 탭이고 설정은 오른쪽 톱니바퀴다. 탭 「작업 보드」(Alt+W)는 프로젝트 안의 화면이라 여기에 없다. */
export const TOP_SCREENS = ['board', 'channel', 'settings'] as const;
export type TopScreen = (typeof TOP_SCREENS)[number];

export interface VideoRoute {
  readonly screen: 'video';
  readonly projectId: number;
  readonly episodeId: number;
  readonly step: VideoStep;
}
export type ProjectRoute = { readonly screen: ProjectScreen; readonly projectId: number } | VideoRoute;
export type ScreenRoute = { readonly screen: TopScreen } | ProjectRoute;

export const PROJECT_SCREEN_LABELS: Readonly<Record<ProjectScreen | 'video', string>> = {
  playlist: '재생목록',
  materials: '자료',
  plan: '기획',
  script: '대본',
  scenes: '장면',
  finish: '제작',
  video: '영상',
};

/** 영상 작업의 결과를 보는 단계. */
const JOB_STEPS: Readonly<Record<string, VideoStep>> = {
  EPISODE: 'script',
  CHECK: 'script',
  REVIEW: 'making',
  RENDER: 'making',
  PUBLISH: 'publish',
  SHORT: 'publish',
  UPLOAD: 'upload',
};
const STAGE_SCREEN: Readonly<Record<string, ProjectScreen>> = { PLAN: 'plan', SCRIPT: 'script', SCENES: 'scenes' };

/** 그 작업의 결과를 보는 화면. */
export function jobRoute(job: {
  readonly kind: string;
  readonly projectId: number;
  readonly stage: string | null;
  readonly episodeId: number | null;
}): ScreenRoute {
  const { kind, projectId, episodeId } = job;
  if (kind === 'IDEAS') {
    return { screen: 'board' };
  }
  const stage = job.stage === null ? undefined : STAGE_SCREEN[job.stage];
  if (stage !== undefined) {
    return { screen: stage, projectId };
  }
  const step = JOB_STEPS[kind];
  if (step !== undefined && episodeId !== null) {
    return { screen: 'video', projectId, episodeId, step };
  }
  return { screen: kind === 'MATERIAL' ? 'materials' : 'playlist', projectId };
}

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
  return route.screen === 'video'
    ? `/projects/${route.projectId}/videos/${route.episodeId}/${route.step}`
    : `/projects/${route.projectId}/${route.screen}`;
}

const OLD_SCREENS: readonly string[] = ['topics', 'lecture', 'publish', 'upload'];

/** 주소의 경로가 화면이면 그 화면, 아니면 null. */
export function parseScreen(pathname: string): ScreenRoute | null {
  if (pathname === '/' || pathname === '') {
    return { screen: 'board' };
  }
  const top = /^\/(channel|settings)\/?$/.exec(pathname);
  if (top !== null) {
    return { screen: top[1] as TopScreen };
  }
  const video = /^\/projects\/(\d{1,9})\/videos\/(\d{1,9})\/([a-z]+)\/?$/.exec(pathname);
  if (video !== null) {
    const step = video[3] as VideoStep;
    return VIDEO_STEPS.includes(step) ? { screen: 'video', projectId: Number(video[1]), episodeId: Number(video[2]), step } : null;
  }
  const m = /^\/projects\/(\d{1,9})\/([a-z]+)\/?$/.exec(pathname);
  if (m === null) {
    return null;
  }
  const screen = m[2] as ProjectScreen;
  const projectId = Number(m[1]);
  if (OLD_SCREENS.includes(screen)) {
    return { screen: 'playlist', projectId };
  }
  return PROJECT_SCREENS.includes(screen) ? { screen, projectId } : null;
}
