import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { buildExecutable } from '@forgestead/agent-core/product/build-executable.ts';

import { APP_NAME } from '../src/app-info.ts';
import { renderAssetFiles, STAGE_JS } from '../src/render/assets.ts';
import { buildStage } from '../src/render/stage-bundle.ts';

/**
 * 실행 파일 빌드: `bun run build [--target=<Bun 대상>] [--outfile=<경로>]`(기본 `dist/video-agent`). 화면 앱을 먼저 빌드한다.
 * 묶는 방법은 core `product/build-executable.ts` 에 있다.
 */
const stage = await buildStage(mkdtempSync(join(tmpdir(), 'va-stage-')));
await buildExecutable({
  serverDir: resolve(import.meta.dir, '..'),
  name: 'video-agent',
  appName: APP_NAME,
  // 장면 쪽이 읽는 글꼴과 수식 CSS(src/render/assets.ts), 3D 장면의 그리개(src/render/stage-bundle.ts)
  files: { ...renderAssetFiles(), [STAGE_JS]: stage.file },
  bundledInputs: stage.inputs,
  // playwright-core 가 Firefox 의 BiDi 에만 쓰는 선택 의존(깔지 않는다)
  external: ['chromium-bidi/*'],
});
