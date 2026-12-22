import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * 화면 앱 빌드. 결과는 서버의 정적 파일 폴더 아래(`server/static/app`)에 놓인다. 서버는 `/api/*` 말고 점(.)이 없는 주소
 * (`/literature` 등)에 그 `index.html` 을 내준다. git 에는 올리지 않는다.
 *
 * 개발 서버(`bun run dev`, http://127.0.0.1:5180/): `/api` 는 실행 중인 서버(`RESEARCH_AGENT_URL`, 기본 http://127.0.0.1:8780)로 넘긴다.
 * 화면에서 상태를 바꾸는 요청(POST 등)을 보내려면 서버의 `.env` 에 `ACCESS_ALLOWED_ORIGINS=http://127.0.0.1:5180` 을 넣는다
 * (다른 출처의 요청을 막는 규칙이 그대로 걸린다).
 */
const SERVER_DIR = fileURLToPath(new URL('../server', import.meta.url));
const BACKEND = process.env.RESEARCH_AGENT_URL ?? 'http://127.0.0.1:8780';

export default defineConfig({
  base: '/',
  plugins: [react()],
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
    port: 5180,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
    proxy: { '/api': { target: BACKEND, ws: false } },
  },
});
