import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { forward } from '@forgestead/agent-core/http/loopback-forward.ts';
import { log } from '@forgestead/agent-core/log.ts';

import type { PlatformView } from '../api/platforms.ts';
import { platformPage, unavailablePage } from './pages.ts';

/**
 * `/<id>/…` 를 그 플랫폼으로 넘긴다. 플랫폼은 자기가 `/` 에 있는 줄 안다.
 *
 * - 부르기 전에 틀의 접근 확인(core `checkAccess`)을 지나야 한다. 여기서 Origin 을 플랫폼의 것으로 바꾸기 때문이다.
 * - Origin 이 없는 요청은 없는 채로 보낸다. 플랫폼은 그것으로 화면이 아닌 도구의 요청을 가려 막는다(core `fromPage`).
 * - 화면 문서만 고쳐 쓴다(pages.ts). API 답과 파일은 받은 그대로 흘려 보낸다.
 */

/** 넘기지 않는 요청 머리글: 연결마다 다른 것과 여기서 다시 정하는 것 */
const DROP_REQUEST = new Set([
  'host',
  'connection',
  'keep-alive',
  'content-length',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'expect',
  'origin',
  'referer',
  'proxy-connection',
]);
const DROP_RESPONSE = new Set(['connection', 'keep-alive', 'transfer-encoding']);
/** 소켓에 그대로 쓸 수 있는 값 */
const PLAIN = /^[\t\x20-\x7e]*$/;

export async function gateway(req: Request, platform: PlatformView, path: string): Promise<Response> {
  const { id, port } = platform;
  // API 답은 화면 문서로 보지 않는다(연구 폴더의 HTML 파일을 고쳐 쓰지 않게)
  const document = req.method === 'GET' && !path.startsWith('/api/') && (req.headers.get('accept') ?? '').includes('text/html');
  if (platform.state !== 'running' || port === null) {
    return unavailable(platform, document);
  }
  const headers: Record<string, string> = {};
  req.headers.forEach((value, name) => {
    if (!DROP_REQUEST.has(name) && PLAIN.test(value) && !(document && name === 'accept-encoding')) {
      headers[name] = value;
    }
  });
  if (req.headers.has('origin')) {
    headers.origin = `http://127.0.0.1:${port}`;
  }
  // 답이 오기 전에 화면이 떠나면 신호로 끊고, 그 뒤로는 본문 흐름의 취소가 소켓을 닫는다. 답을 흘리는 중에 신호로 끊으면
  // Bun 이 이미 버린 흐름에 오류를 내서 처리되지 않은 거부로 틀이 죽는다(실측)
  const waiting = new AbortController();
  const leave = (): void => waiting.abort();
  req.signal.addEventListener('abort', leave, { once: true });
  let res;
  try {
    res = await forward({ port, method: req.method, path, headers, body: bodyOf(req), signal: waiting.signal });
  } catch (e) {
    if (!req.signal.aborted) {
      log.warn(`${platform.name} 에 넘기지 못했습니다: ${req.method} ${path.split('?')[0]}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return unavailable(platform, document);
  } finally {
    req.signal.removeEventListener('abort', leave);
  }
  const out = new Headers();
  for (const [name, value] of res.headers) {
    if (!DROP_RESPONSE.has(name)) {
      out.set(name, value);
    }
  }
  const location = out.get('location');
  if (location !== null) {
    out.set('location', relocate(location, id, port));
  }
  if (document && (out.get('content-type') ?? '').includes('text/html')) {
    out.delete('content-length');
    out.delete('etag');
    return new Response(platformPage(await new Response(res.body).text(), id), { status: res.status, headers: out });
  }
  const empty = req.method === 'HEAD' || [204, 205, 304].includes(res.status);
  return new Response(empty ? null : res.body, { status: res.status, headers: out });
}

function bodyOf(req: Request): Parameters<typeof forward>[0]['body'] {
  if (req.body === null) {
    return new Uint8Array();
  }
  const length = req.headers.get('content-length');
  return { stream: req.body, length: length === null ? null : Number(length) };
}

/** 플랫폼 안의 주소로 보내는 이동을 틀의 주소로 바꾼다. 밖으로 가는 이동은 그대로 둔다. */
export function relocate(location: string, id: PlatformId, port: number): string {
  const own = `http://127.0.0.1:${port}`;
  const path = location.startsWith(`${own}/`) ? location.slice(own.length) : location;
  return path.startsWith('/') && !path.startsWith('//') ? `/${id}${path}` : location;
}

function unavailable(platform: PlatformView, document: boolean): Response {
  const headers = { 'Cache-Control': 'no-store', 'Retry-After': '2' };
  return document
    ? new Response(unavailablePage(platform), { status: 503, headers: { ...headers, 'Content-Type': 'text/html;charset=utf-8' } })
    : Response.json({ ok: false, result: `${platform.label} 플랫폼이 켜져 있지 않습니다.` }, { status: 503, headers });
}
