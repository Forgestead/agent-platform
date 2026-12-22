import { resolve } from 'node:path';

import { buildExecutable } from '@forgestead/agent-core/product/build-executable.ts';

import { APP_NAME } from '../src/app-info.ts';

/**
 * 실행 파일 빌드: `bun run build [--target=<Bun 대상>] [--outfile=<경로>]`(기본 `dist/research-agent`). 화면 앱을 먼저 빌드한다.
 * 묶는 방법은 core `product/build-executable.ts` 에 있다.
 */
await buildExecutable({
  serverDir: resolve(import.meta.dir, '..'),
  name: 'research-agent',
  appName: APP_NAME,
});
