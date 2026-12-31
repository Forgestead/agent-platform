import { checkAccess } from '@forgestead/agent-core/http/access-control.ts';
import { embeddedStatic, serveEmbedded } from '@forgestead/agent-core/http/embedded-static.ts';
import { maintainRoutes } from '@forgestead/agent-core/http/maintain-routes.ts';
import { peerRoutes } from '@forgestead/agent-core/http/peer-routes.ts';
import { serveStatic } from '@forgestead/agent-core/http/static.ts';
import { systemControlRoutes } from '@forgestead/agent-core/http/system-control.ts';
import { supervised } from '@forgestead/agent-core/platform/run-mode.ts';
import { Hono } from 'hono';

import { parseScreen } from '../api/screens.ts';
import type { Services } from '../boot/services.ts';
import { videoSelf } from '../config/peers.ts';
import { shellSearch } from '../shell/search.ts';
import { shellStatus } from '../shell/status.ts';
import { chatRoutes } from './chat-routes.ts';
import { eventsRoute } from './events-route.ts';
import { jobRoutes } from './job-routes.ts';
import { lectureRoutes } from './lecture-routes.ts';
import { productionRoutes } from './production-routes.ts';
import { projectRoutes } from './project-routes.ts';
import { receiveRoutes } from './receive-routes.ts';
import { errorBody, errorResponse } from './respond.ts';
import { settingsRoutes } from './settings-routes.ts';
import { shellRoutes } from './shell-routes.ts';
import { stageRoutes } from './stage-routes.ts';
import { systemRoutes } from './system-routes.ts';
import { topicRoutes } from './topic-routes.ts';
import { voiceRoutes } from './voice-routes.ts';
import { publishRoutes } from './publish-routes.ts';
import { youtubeRoutes } from './youtube-routes.ts';

export type Handler = (req: Request) => Promise<Response>;

/** 화면 앱 빌드(`web/` -> `static/app/`)의 첫 문서. */
export const APP_INDEX = '/app/index.html';

export const MISSING_APP_HTML = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>Video Agent</title></head>
<body style="font-family:sans-serif;max-width:640px;margin:60px auto;line-height:1.6">
<h1>화면 빌드가 없습니다</h1>
<p>저장소의 <code>web/</code> 폴더에서 아래를 실행한 뒤 이 페이지를 새로 여세요(서버는 다시 실행하지 않아도 됩니다).</p>
<pre>bun install
bun run build</pre>
</body></html>
`;

/**
 * 요청 처리기. 접근 보호(core `checkAccess`)를 라우터 **앞**에 둔다 — 모든 요청이 지나간다.
 * 화면 주소(`/`, `/projects/<id>/<화면>`)는 화면 앱의 첫 문서, 그 밖의 GET 은 정적 파일(`static/`)이다.
 * `exit` 는 재시작, 종료 요청이 부른다(`main.ts` 의 정리 뒤 종료).
 */
export function createHandler(s: Services, exit: (code: number) => void): Handler {
  const app = createApp(s, exit);
  const rules = { ...s.config.access, port: s.config.port };
  return async (req) => {
    const rejected = checkAccess(req, rules);
    if (rejected !== null) {
      return rejected;
    }
    return app.fetch(req);
  };
}

function createApp(s: Services, exit: (code: number) => void): Hono {
  const app = new Hono();
  for (const register of [
    systemRoutes(s),
    eventsRoute(s),
    jobRoutes(s),
    projectRoutes(s),
    stageRoutes(s),
    lectureRoutes(s),
    productionRoutes(s),
    topicRoutes(s),
    chatRoutes(s),
    publishRoutes(s),
    youtubeRoutes(s),
    settingsRoutes(s),
    voiceRoutes(s),
    receiveRoutes(s),
    // 통합 틀이 읽는 소개서와 상태
    shellRoutes(
      s.config.version,
      () => shellStatus(s),
      (q) => shellSearch(s, q),
    ),
  ]) {
    register(app);
  }
  // 위 막대 렌치 단추: 「플랫폼 관리」 창과, 고친 것을 반영하는 재시작
  maintainRoutes(app, s.maintain);
  systemControlRoutes(app, { supervised: supervised(s.config.runMode), busy: () => s.busy(), exit });
  // 위 막대 「플랫폼 전환」 메뉴: GET /api/platforms, 다른 제품의 확인 호출 GET /api/platforms/self(찾기를 끄면 없음).
  // 자기 소개의 포트는 실제로 연 포트다(main.ts 가 `config.port` 를 그 값으로 바꿔 넘긴다)
  peerRoutes(app, { self: videoSelf(s.config.version, s.config.port), opts: s.config.peers });

  app.notFound(async (c) => {
    const method = c.req.method;
    const path = c.req.path;
    // 대소문자를 가리지 않는 파일 시스템에서 `/API/…` 로 돌아가지 못하게 소문자로 본다
    const lower = path.toLowerCase();
    const isApi = lower === '/api' || lower.startsWith('/api/');
    if ((method === 'GET' || method === 'HEAD') && !isApi) {
      if (parseScreen(path) !== null) {
        const index = await staticFile(s.config.staticDir, APP_INDEX, c.req.raw);
        return (
          index ??
          new Response(MISSING_APP_HTML, {
            status: 503,
            headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-cache' },
          })
        );
      }
      const res = await staticFile(s.config.staticDir, path, c.req.raw);
      if (res !== null) {
        return res;
      }
    }
    return c.json(errorBody('찾을 수 없습니다.'), 404);
  });

  app.onError((err, c) => errorResponse(err, c.req.method, c.req.path));
  return app;
}

/** 정적 파일: 실행 파일이면 안에 넣은 것, 소스로 돌면 `static/`. 없으면 null. */
async function staticFile(staticDir: string | null, path: string, req: Request): Promise<Response | null> {
  const embedded = embeddedStatic();
  if (embedded !== null) {
    return serveEmbedded(embedded, path, req);
  }
  return staticDir === null ? null : serveStatic(staticDir, path, req);
}
