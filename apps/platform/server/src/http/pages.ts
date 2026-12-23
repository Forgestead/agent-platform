import { join } from 'node:path';

import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { embeddedStatic, serveEmbedded } from '@forgestead/agent-core/http/embedded-static.ts';
import { serveStatic } from '@forgestead/agent-core/http/static.ts';
import { BASE_META } from '@forgestead/contract/base.ts';

/**
 * 문서 머리에 넣는 줄: 왼쪽 메뉴의 자리와 메뉴 묶음(`web/src/rail/`). 자리는 메뉴가 뜨기 전에 잡아 두어 화면이 밀리지 않는다.
 * 플랫폼이 스크립트로 띄운 작은 창(`opener` 가 있다)에는 메뉴를 두지 않는다.
 */
export const RAIL_HEAD = `
    <style>[data-shell] { --shell-rail: 84px; } [data-shell] body { padding-left: var(--shell-rail); } @media (max-width: 720px) { [data-shell] { --shell-rail: 52px; } }</style>
    <script>if (window.opener === null) document.documentElement.dataset.shell = '';</script>`;

/** 플랫폼의 화면 문서를 `/<id>/` 아래에서 돌게 고친다: 스크립트와 스타일의 주소, 화면 코드가 읽을 앞부분(contract `base.ts`), 왼쪽 메뉴. */
export function platformPage(html: string, id: PlatformId): string {
  const extra = `\n    <meta name="${BASE_META}" content="/${id}">${RAIL_HEAD}\n    <script type="module" src="/app/rail.js"></script>`;
  return html.replace(/(\s(?:src|href)=")\/(?!\/)/g, `$1/${id}/`).replace(/<head(\s[^>]*)?>/i, (head) => head + extra);
}

/** 틀의 화면 파일. 소스에서는 `server/static`, 실행 파일에서는 안에 넣은 것을 읽는다. */
const STATIC_DIR = join(import.meta.dir, '..', '..', 'static');

export function shellFile(pathname: string, req: Request): Promise<Response | null> {
  const files = embeddedStatic();
  return files === null ? serveStatic(STATIC_DIR, pathname, req) : serveEmbedded(files, pathname, req);
}

/** 틀의 화면 문서(홈, 알림, 설정, 꺼진 플랫폼의 자리) */
export async function shellPage(req: Request, status = 200): Promise<Response> {
  // 고쳐 내주므로 파일의 ETag 로 304 를 주지 않는다
  const file = await shellFile('/app/index.html', new Request(req.url));
  const headers = { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' };
  if (file === null) {
    return new Response(
      '<!doctype html><meta charset="utf-8"><p>화면을 아직 빌드하지 않았습니다. <code>bun run start</code> 로 띄우세요.</p>',
      {
        status: 503,
        headers,
      },
    );
  }
  const html = (await file.text()).replace(/<head(\s[^>]*)?>/i, (head) => head + RAIL_HEAD);
  return new Response(html, { status, headers });
}
