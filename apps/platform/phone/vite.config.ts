import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * 폰 웹앱 빌드. 결과는 틀이 폰이 붙는 문으로 내주는 폴더(`server/static/phone`)에 놓이고 git 에는 올리지 않는다.
 * 개발 서버(`bun run dev`, http://localhost:5190/)는 `/device` 를 떠 있는 틀(기본 http://127.0.0.1:8801)로 넘긴다.
 * 「모바일 연동」 화면의 주소를 `http://localhost:5190` 으로 적어야 등록과 본인 확인이 된다.
 */
const SERVER_DIR = fileURLToPath(new URL('../server', import.meta.url));

export default defineConfig({
  base: '/',
  plugins: [react()],
  resolve: { alias: { '@api': `${SERVER_DIR}/src/api` } },
  // .env 를 읽지 않는다(다른 설정이 화면 빌드에 섞이지 않게)
  envDir: false,
  build: { outDir: `${SERVER_DIR}/static/phone`, emptyOutDir: true, target: 'es2022', license: { fileName: '.vite/license.json' } },
  server: {
    host: 'localhost',
    port: 5190,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
    proxy: { '/device': { target: process.env.PHONE_URL ?? 'http://127.0.0.1:8801' } },
  },
});
