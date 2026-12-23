import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { serveStatic } from '@forgestead/agent-core/http/static.ts';

/** 폰 웹앱(`phone/`) 빌드가 놓이는 곳. git 에 올리지 않는다 */
export const APP_DIR = fileURLToPath(new URL('../../../static/phone', import.meta.url));

/**
 * 웹앱은 자기 출처의 것만 싣고 부른다. 다른 사이트가 이 화면을 틀 안에 넣지 못한다(누르기 가로채기).
 * `style-src` 의 inline 은 React 의 `style` 속성 때문이다.
 */
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
} as const;

const NOT_BUILT = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Forgestead</title><body style="font-family:system-ui;padding:2rem"><h1>웹앱을 아직 빌드하지 않았습니다</h1>
<p>PC 의 <code>apps/platform/server</code> 폴더에서 <code>bun run start</code> 로 통합 틀을 다시 띄우세요.</p></body></html>`;

export function appBuilt(dir: string = APP_DIR): boolean {
  return existsSync(join(dir, 'index.html'));
}

/** 웹앱의 파일. 화면 주소는 `#` 뒤에 있어 서버는 `/` 하나만 안다. 없는 파일이면 null. */
export async function webAppResponse(req: Request, dir: string = APP_DIR): Promise<Response | null> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return null;
  }
  const { pathname } = new URL(req.url);
  if (pathname === '/' && !appBuilt(dir)) {
    return new Response(NOT_BUILT, { status: 503, headers: { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' } });
  }
  const res = await serveStatic(dir, pathname === '/' ? '/index.html' : pathname, req);
  if (res === null) {
    return null;
  }
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    res.headers.set(name, value);
  }
  if (pathname.endsWith('.webmanifest')) {
    res.headers.set('Content-Type', 'application/manifest+json');
  }
  return res;
}
