import { join } from 'node:path';

import { checkAccess } from '@forgestead/agent-core/http/access-control.ts';
import { peerRoutes } from '@forgestead/agent-core/http/peer-routes.ts';
import { serveStatic } from '@forgestead/agent-core/http/static.ts';
import { Hono } from 'hono';

import { APP_DIR } from '../app-info.ts';
import type { Services } from '../boot/services.ts';
import { researchSelf } from '../config/peers.ts';
import { eventsRoute } from './events-route.ts';
import { experimentRoutes } from './experiment-routes.ts';
import { harnessRoutes } from './harness-routes.ts';
import { jobRoutes } from './job-routes.ts';
import { projectRoutes } from './project-routes.ts';
import { referenceRoutes } from './reference-routes.ts';
import { errorBody, errorResponse } from './respond.ts';
import { systemRoutes } from './system-routes.ts';

/** API 라우트를 모은 Hono 앱. 오류는 `{ ok: false, result }`(`respond.ts`): 입력 400, 없음 404, 충돌 409, 그 밖 500. */
export function createApi(s: Services): Hono {
  const app = new Hono();
  app.onError((e, c) => errorResponse(e, c.req.method, c.req.path));
  app.notFound((c) => c.json(errorBody(`없는 API 입니다: ${c.req.method} ${c.req.path}`), 404));
  systemRoutes(app, s);
  eventsRoute(app, s);
  projectRoutes(app, s);
  referenceRoutes(app, s);
  experimentRoutes(app, s);
  jobRoutes(app, s);
  harnessRoutes(app, s);
  // 상단바 「플랫폼 전환」 메뉴: GET /api/platforms, 다른 제품의 확인 호출 GET /api/platforms/self
  peerRoutes(app, { self: researchSelf(s.config.version, s.config.port), opts: s.config.peers });
  return app;
}

/**
 * 요청 처리기: 접근 보호(모든 요청, 경로 무관) -> `/api/*` 는 Hono, 그 밖은 화면 앱 정적 파일(없는 경로는 index.html).
 * `config.port` 는 실제로 연 포트여야 한다(접근 보호와 자기 소개가 쓴다).
 */
export function createHandler(s: Services): (req: Request) => Promise<Response> {
  const api = createApi(s);
  const appDir = s.config.staticDir === null ? null : join(s.config.staticDir, APP_DIR);
  const rules = { ...s.config.access, port: s.config.port };
  return async (req) => {
    const rejected = checkAccess(req, rules);
    if (rejected !== null) {
      return rejected;
    }
    const url = new URL(req.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return api.fetch(req);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response(null, { status: 405 });
    }
    if (appDir !== null) {
      const file = await serveStatic(appDir, url.pathname === '/' ? '/index.html' : url.pathname, req);
      if (file !== null) {
        return file;
      }
      // 화면 앱의 탭 주소(/literature 등)는 index.html 로
      if (!url.pathname.includes('.')) {
        const index = await serveStatic(appDir, '/index.html', req);
        if (index !== null) {
          return index;
        }
      }
    }
    if (url.pathname === '/') {
      return new Response('화면 앱이 빌드되지 않았습니다. web 폴더에서 `bun run build` 를 돌리세요.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    return new Response('없는 주소입니다.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  };
}
