import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { BASE_META } from '@forgestead/contract/base.ts';

import type { PlatformView } from '../api/platforms.ts';

/** 플랫폼의 화면 문서를 `/<id>/` 아래에서 돌게 고친다: 스크립트와 스타일의 주소, 화면 코드가 읽을 앞부분(contract `base.ts`). */
export function platformPage(html: string, id: PlatformId): string {
  return html
    .replace(/(\s(?:src|href)=")\/(?!\/)/g, `$1/${id}/`)
    .replace(/<head(\s[^>]*)?>/i, (head) => `${head}\n    <meta name="${BASE_META}" content="/${id}">`);
}

const STATE_TEXT: Readonly<Record<PlatformView['state'], string>> = {
  missing: '설치되어 있지 않습니다.',
  stopped: '꺼져 있습니다.',
  starting: '켜는 중입니다. 다 켜지면 저절로 열립니다.',
  running: '잠시 답이 없습니다. 다시 이어지면 저절로 열립니다.',
  stopping: '끄는 중입니다.',
  failed: '켜지 못했습니다.',
};

/** 플랫폼이 꺼져 있을 때 그 자리에 보이는 문서 */
export function unavailablePage(p: PlatformView): string {
  const waiting = p.state === 'starting' || p.state === 'running';
  return `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    ${waiting ? '<meta http-equiv="refresh" content="2">' : ''}
    <title>${escapeHtml(p.name)}</title>
  </head>
  <body>
    <main>
      <h1>${escapeHtml(p.label)}</h1>
      <p>${STATE_TEXT[p.state]}${p.error === null ? '' : ` ${escapeHtml(p.error)}`}</p>
      <p><a href="/">홈으로</a></p>
    </main>
  </body>
</html>
`;
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
