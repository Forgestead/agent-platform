import { join } from 'node:path';

import { checkAccess } from '@forgestead/agent-core/http/access-control.ts';
import { embeddedStatic, serveEmbedded } from '@forgestead/agent-core/http/embedded-static.ts';
import { maintainRoutes } from '@forgestead/agent-core/http/maintain-routes.ts';
import { peerRoutes } from '@forgestead/agent-core/http/peer-routes.ts';
import { serveStatic } from '@forgestead/agent-core/http/static.ts';
import { systemControlRoutes } from '@forgestead/agent-core/http/system-control.ts';
import { supervised } from '@forgestead/agent-core/platform/run-mode.ts';
import { Hono } from 'hono';

import { APP_DIR } from '../app-info.ts';
import type { Services } from '../boot/services.ts';
import { researchSelf } from '../config/peers.ts';
import { shellSearch } from '../shell/search.ts';
import { shellStatus } from '../shell/status.ts';
import { eventsRoute } from './events-route.ts';
import { experimentRoutes } from './experiment-routes.ts';
import { harnessRoutes } from './harness-routes.ts';
import { jobRoutes } from './job-routes.ts';
import { projectRoutes } from './project-routes.ts';
import { referenceRoutes } from './reference-routes.ts';
import { errorBody, errorResponse } from './respond.ts';
import { setupRoutes } from './setup-routes.ts';
import { shellRoutes } from './shell-routes.ts';
import { closedGuard, studyRoutes } from './study-routes.ts';
import { submissionRoutes } from './submission-routes.ts';
import { systemRoutes } from './system-routes.ts';
import { watchRoutes } from './watch-routes.ts';

/** API 라우트를 모은 Hono 앱. 오류는 `{ ok: false, result }`(`respond.ts`): 입력 400, 없음 404, 충돌 409, 그 밖 500. */
export function createApi(s: Services, exit: (code: number) => void): Hono {
  const app = new Hono();
  app.onError((e, c) => errorResponse(e, c.req.method, c.req.path));
  app.notFound((c) => c.json(errorBody(`없는 API입니다: ${c.req.method} ${c.req.path}`), 404));
  systemRoutes(app, s);
  eventsRoute(app, s);
  closedGuard(app, s);
  studyRoutes(app, s);
  submissionRoutes(app, s);
  projectRoutes(app, s);
  referenceRoutes(app, s);
  watchRoutes(app, s);
  experimentRoutes(app, s);
  jobRoutes(app, s);
  harnessRoutes(app, s);
  setupRoutes(app, s);
  // 상단바 렌치 버튼: 「플랫폼 관리」 창과, 고친 것을 반영하는 재시작
  maintainRoutes(app, s.maintain);
  systemControlRoutes(app, { supervised: supervised(s.config.runMode), busy: () => s.busy(), exit });
  // 상단바 「플랫폼 전환」 메뉴: GET /api/platforms, 다른 제품의 확인 호출 GET /api/platforms/self
  peerRoutes(app, { self: researchSelf(s.config.version, s.config.port), opts: s.config.peers });
  // 통합 틀이 읽는 소개서와 상태
  shellRoutes(
    s.config.version,
    () => shellStatus(s),
    (q) => shellSearch(s, q),
  )(app);
  return app;
}

/**
 * 요청 처리기: 접근 보호(모든 요청, 경로 무관) -> `/api/*` 는 Hono, 그 밖은 화면 앱 정적 파일(없는 경로는 index.html).
 * `config.port` 는 실제로 연 포트여야 한다(접근 보호와 자기 소개가 쓴다). `exit` 는 재시작, 종료 요청이 부른다(`main.ts` 의 정리 뒤 종료).
 */
export function createHandler(s: Services, exit: (code: number) => void): (req: Request) => Promise<Response> {
  const api = createApi(s, exit);
  const screen = screenFiles(s.config.staticDir);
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
    const file = await screen(url.pathname === '/' ? '/index.html' : url.pathname, req);
    if (file !== null) {
      return file;
    }
    // 화면 앱의 탭 주소(/literature 등)는 index.html 로
    if (!url.pathname.includes('.')) {
      const index = await screen('/index.html', req);
      if (index !== null) {
        return index;
      }
    }
    if (url.pathname === '/') {
      return new Response('화면 앱이 빌드되지 않았습니다. web 폴더에서 `bun run build`를 돌리세요.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    return new Response('없는 주소입니다.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  };
}

/** 화면 앱의 파일을 내준다: 실행 파일이면 안에 넣은 것, 소스로 돌면 `static/app`. 없으면 null. */
function screenFiles(staticDir: string | null): (path: string, req: Request) => Promise<Response | null> {
  const embedded = embeddedStatic();
  if (embedded !== null) {
    return (path, req) => serveEmbedded(embedded, `/${APP_DIR}${path}`, req);
  }
  return async (path, req) => (staticDir === null ? null : serveStatic(join(staticDir, APP_DIR), path, req));
}
