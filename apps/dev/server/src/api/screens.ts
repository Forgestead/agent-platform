/**
 * 화면(탭) 목록 — 서버와 화면(`web/`)이 함께 쓴다. 이 폴더(`src/api`)의 파일은 아무것도 가져오지 않는다(화면 빌드가 그대로 묶는다).
 *
 * 화면 주소는 `/home`·`/agent` 처럼 확장자가 없다. 서버는 이 주소에 화면 앱(`static/app/index.html`)을 내주고, 화면 앱이 탭을 고른다.
 * 옛 주소(`pages` — 옛 화면 문서 `/agent.html#…` 와 이름이 바뀐 화면의 예전 주소 `/platform`, 알림 글의 링크와 즐겨찾기에 남아 있다)는
 * 서버가 화면 주소로 넘긴다.
 */
export interface Screen {
  /** 화면 id(영문 — 알림함의 「○○ 화면」 표기와 저장 키에 쓴다) */
  readonly id: string;
  /** 화면 주소 */
  readonly path: string;
  /** 옛 주소들(화면 주소로 넘긴다) — 옛 문서 주소(`/agent.html`)와 이름이 바뀐 화면의 예전 주소(`/platform`) */
  readonly pages: readonly string[];
  /** 화면 이름(탭, 문서 제목, 알림함) */
  readonly label: string;
  /** 단축키 Alt+숫자. 탭 안의 화면이면 null */
  readonly key: string | null;
  /** 상단바에서 자리: 탭, 오른쪽 위의 톱니바퀴, 다른 탭 안(그 탭의 화면 id) */
  readonly place: 'tab' | 'gear' | { readonly inside: string };
}

export const SCREENS: readonly Screen[] = [
  { id: 'home', path: '/home', pages: ['/home.html'], label: '현황', key: '1', place: 'tab' },
  // 3.35.0 에 「계획」(/plan)과 「이슈」를 「작업」으로 합쳤다. 알림과 폰은 계획을 여전히 `/plan#p=…` 로 가리킨다: 서버가 넘기고 # 는 브라우저가 이어 준다
  { id: 'agent', path: '/agent', pages: ['/agent.html', '/plan'], label: '작업', key: '2', place: 'tab' },
  { id: 'workspace', path: '/workspace', pages: ['/workspace.html'], label: '작업 공간', key: '3', place: 'tab' },
  // 작업 탭 안의 화면이다. 주소는 옛 탭 「리서치」의 것 그대로다
  { id: 'research', path: '/research', pages: ['/research.html'], label: '조사', key: null, place: { inside: 'agent' } },
  // 3.3.0 에 「플랫폼」(/platform)에서 이름을 바꿨고, 3.11.0 에 메신저 화면을 뺐다 — 즐겨찾기와 예전 알림 링크를 위해 옛 주소를 받는다
  {
    id: 'settings',
    path: '/settings',
    pages: ['/platform', '/platform.html', '/messenger', '/messenger.html'],
    label: '설정',
    key: '4',
    place: 'gear',
  },
];

/** 첫 화면 */
export const HOME_PATH = '/home';

/** 화면 앱의 빌드 결과가 놓이는 곳(정적 파일 폴더 기준)과 그 주소 앞부분 */
export const APP_DIR = 'app';
export const APP_BASE = `/${APP_DIR}/`;

/**
 * 주소의 경로를 화면으로. 화면 주소(`/agent`)와 옛 주소(`/agent.html`·`/platform`) 둘 다 받는다. 화면이 아니면 null.
 * `/` 는 첫 화면이다.
 */
export function screenOf(pathname: string): Screen | null {
  if (pathname === '/' || pathname === '') {
    return SCREENS.find((s) => s.path === HOME_PATH) ?? null;
  }
  return SCREENS.find((s) => s.path === pathname || s.pages.includes(pathname)) ?? null;
}
