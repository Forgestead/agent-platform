import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * 틀의 화면 빌드. 결과는 `server/static/app` 에 놓이고 서버가 `/app/` 으로 내준다. git 에는 올리지 않는다.
 * 묶음은 둘이다: 틀의 화면(`index.html`)과, 플랫폼 화면에도 끼워 넣는 왼쪽 메뉴(`rail.js`). 서버가 이름을 알아야 해서 메뉴는
 * 이름에 해시를 붙이지 않는다.
 */
const SERVER_DIR = fileURLToPath(new URL('../server', import.meta.url));

export default defineConfig({
  base: '/app/',
  plugins: [react()],
  resolve: { alias: { '@api': `${SERVER_DIR}/src/api` } },
  envDir: false,
  publicDir: false,
  build: {
    outDir: `${SERVER_DIR}/static/app`,
    emptyOutDir: true,
    target: 'es2022',
    license: { fileName: '.vite/license.json' },
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('index.html', import.meta.url)),
        rail: fileURLToPath(new URL('src/rail/rail.ts', import.meta.url)),
      },
      output: { entryFileNames: (chunk) => (chunk.name === 'rail' ? 'rail.js' : 'assets/[name]-[hash].js') },
    },
  },
});
