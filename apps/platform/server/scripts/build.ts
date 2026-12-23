import { resolve } from 'node:path';

import { buildExecutable } from '@forgestead/agent-core/product/build-executable.ts';

/**
 * 실행 파일 빌드: `bun run build [--target=<Bun 대상>] [--outfile=<경로>]`(기본 `dist/agent-platform`).
 * 화면(`web/`)과 폰 웹앱(`phone/`)을 먼저 빌드한다. 플랫폼은 넣지 않는다. 틀이 따로 받아 설치한다.
 */
await buildExecutable({
  serverDir: resolve(import.meta.dir, '..'),
  name: 'agent-platform',
  appName: '통합 틀',
  moreAppDirs: ['phone'],
});
