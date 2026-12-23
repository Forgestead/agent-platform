/**
 * 통합 틀은 플랫폼 화면을 `/<id>/` 아래에 연다. 틀이 화면 문서에 `<meta name="shell-base" content="/dev">` 를 넣어 주고,
 * 화면은 이 파일로 앞부분을 붙이고 뗀다. 플랫폼을 혼자 띄우면 앞부분이 없어 모두 그대로다.
 * 브라우저에서 돌므로 아무것도 가져오지 않는다.
 *
 * 규칙: 코드 안의 주소는 늘 앞부분이 없는 플랫폼 안의 경로다. 브라우저에 넘기는 자리(`href`, `src`, `fetch`, `EventSource`,
 * `history`)에서만 {@link appUrl} 을 부르고, 브라우저에서 읽는 자리에서만 {@link localPath} 나 {@link here} 를 부른다.
 */
export const BASE_META = 'shell-base';

/** 문서에 적힌 앞부분(`/dev`). 없거나 꼴이 다르면 빈 글. */
export function readBase(content: string | null | undefined): string {
  return content != null && /^\/[a-z][a-z0-9-]*$/.test(content) ? content : '';
}

/** 브라우저의 전역 중 쓰는 칸만(이 묶음은 서버도 가져와 DOM 타입을 싣지 않는다) */
const page = globalThis as {
  readonly document?: { querySelector(s: string): { getAttribute(name: string): string | null } | null };
  readonly location?: { readonly pathname: string };
};

const BASE: string = readBase(page.document?.querySelector(`meta[name="${BASE_META}"]`)?.getAttribute('content'));

/** 통합 틀 안에서 열렸는가 */
export const inShell: boolean = BASE !== '';

/** 플랫폼 안의 경로(`/agent`, `/api/…`)를 브라우저가 부를 주소로. 다른 사이트의 주소와 `#…` 는 그대로 둔다. */
export function appUrl(path: string, base: string = BASE): string {
  return path.startsWith('/') && !path.startsWith('//') ? base + path : path;
}

/** 브라우저의 경로를 플랫폼 안의 경로로. 이 플랫폼의 주소가 아니면 null. */
export function localPath(pathname: string, base: string = BASE): string | null {
  if (base === '') {
    return pathname;
  }
  if (pathname === base) {
    return '/';
  }
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : null;
}

/** 지금 화면의 플랫폼 안 경로. */
export function here(): string {
  return localPath(page.location?.pathname ?? '/') ?? '/';
}
