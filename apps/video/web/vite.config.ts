import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

import { parseScreen } from '../server/src/api/screens.ts';

/**
 * 화면 앱 빌드. 결과는 서버의 정적 파일 폴더 아래(`server/static/app`)에 놓인다 — 서버가 화면 주소(`/`, `/projects/<id>/<화면>`)에
 * 그 `index.html` 을 내준다. git 에는 올리지 않는다.
 *
 * 개발 서버(`bun run dev`, http://127.0.0.1:5190/): 화면 주소는 이 앱, 그 밖(API)은 실행 중인 서버
 * (`VIDEO_AGENT_URL`, 기본 http://127.0.0.1:8790)로 넘긴다. 화면에서 상태를 바꾸는 요청(POST)을 보내려면
 * 서버의 `.env` 에 `ACCESS_ALLOWED_ORIGINS=http://127.0.0.1:5190` 을 넣는다.
 */
const SERVER_DIR = fileURLToPath(new URL('../server', import.meta.url));
const BACKEND = process.env.VIDEO_AGENT_URL ?? 'http://127.0.0.1:8790';
const APP_BASE = '/app/';

/** 개발 서버: 화면 주소를 앱의 첫 문서로 돌린다(빌드 뒤에는 서버가 같은 일을 한다 — `server/src/http/app.ts`). */
function screenRoutes(): Plugin {
  return {
    name: 'video-agent-screen-routes',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const path = (req.url ?? '/').split(/[?#]/)[0] ?? '/';
        if (parseScreen(path) !== null) {
          req.url = APP_BASE;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: APP_BASE,
  plugins: [react(), screenRoutes()],
  resolve: { alias: { '@api': `${SERVER_DIR}/src/api` } },
  // .env 를 읽지 않는다(서버의 비밀값이 화면 빌드에 섞이지 않게). 공개 파일 폴더도 쓰지 않는다
  envDir: false,
  publicDir: false,
  build: {
    outDir: `${SERVER_DIR}/static/app`,
    emptyOutDir: true,
    target: 'es2022',
    // 묶인 패키지의 라이선스 목록. 실행 파일 빌드가 서드파티 목록에 쓴다(server/scripts/build.ts)
    license: { fileName: '.vite/license.json' },
  },
  server: {
    host: '127.0.0.1',
    // 제품마다 다른 포트(영상 5190)라 여러 제품의 화면 개발 서버를 함께 띄울 수 있다
    port: 5190,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
    proxy: { '^/(?!app/)': { target: BACKEND, ws: false } },
  },
});
