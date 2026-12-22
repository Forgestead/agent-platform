import { readFileSync } from 'node:fs';
import type { ExternalListen } from '../config.ts';
import { UPLOAD_BODY_MAX } from './device-app.ts';

/**
 * 밖 리스너. core `listen` 은 127.0.0.1 고정이라, 폰이 붙는 문만 여기 한 곳에서 `Bun.serve` 를 직접 부른다.
 * 처리기는 웹앱 파일과 기기 API(`http/device-app.ts`)만 받는다. core `listen` 과 같이 유휴 끊기를 끈다(SSE 중계가 끊기지 않게).
 */
export function listenExternal(
  at: ExternalListen,
  handler: (req: Request) => Response | Promise<Response>,
  tls: { readonly cert: string; readonly key: string } | null,
): ReturnType<typeof Bun.serve> {
  return Bun.serve({
    hostname: at.host,
    port: at.port,
    idleTimeout: 0,
    maxRequestBodySize: UPLOAD_BODY_MAX,
    ...(tls === null ? {} : { tls: { cert: readFileSync(tls.cert, 'utf8'), key: readFileSync(tls.key, 'utf8') } }),
    fetch: handler,
  });
}
