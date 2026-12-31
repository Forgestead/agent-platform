import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { embeddedFiles } from '@forgestead/agent-core/platform/embedded-files.ts';

import type { StageScene } from '../../stage/data.ts';
import { assetUrl, setStageFile, STAGE_JS } from './assets.ts';

/**
 * 3D 장면의 그리개(`stage/`, three.js)를 브라우저가 읽을 파일 하나로 묶는다. 실행 파일에는 빌드할 때 묶은 것이 들어 있고,
 * 소스로 돌면 처음 쓸 때 한 번 묶는다.
 */
export async function buildStage(outDir: string): Promise<{ readonly file: string; readonly inputs: readonly string[] }> {
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, '../../stage/main.ts')],
    target: 'browser',
    format: 'iife',
    minify: true,
    metafile: true,
    outdir: outDir,
    naming: 'stage.js',
  });
  if (!result.success) {
    throw new Error(`3D 장면의 코드를 묶지 못했습니다: ${result.logs.map(String).join('\n')}`);
  }
  // 메타 정보는 Bun 판에 따라 글(JSON)이나 객체로 온다
  const meta = (typeof result.metafile === 'string' ? JSON.parse(result.metafile) : result.metafile) as
    { inputs?: Record<string, unknown> } | undefined;
  return { file: join(outDir, 'stage.js'), inputs: Object.keys(meta?.inputs ?? {}) };
}

let prepared: Promise<void> | null = null;
let hash = '';

/**
 * 3D 장면이 있는 쪽을 만들기 전에 부른다. 임시 폴더는 운영체제가 치울 수 있어, 묶은 파일이 없어졌으면 다시 묶는다.
 * 실패는 기억하지 않는다(다음 영상이 다시 해 본다).
 */
export async function prepareStage(makeDir: () => string): Promise<void> {
  if (prepared !== null) {
    await prepared;
    if (existsSync(fileURLToPath(assetUrl(STAGE_JS)))) {
      return;
    }
  }
  prepared = prepare(makeDir).catch((e: unknown) => {
    prepared = null;
    throw e;
  });
  await prepared;
}

async function prepare(makeDir: () => string): Promise<void> {
  if (embeddedFiles().size === 0) {
    setStageFile((await buildStage(makeDir())).file);
  }
  hash = createHash('sha256')
    .update(readFileSync(fileURLToPath(assetUrl(STAGE_JS))))
    .digest('hex')
    .slice(0, 16);
}

/** 쪽에 싣는 줄. 그리개가 바뀌면 조각도 다시 찍도록 해시를 함께 적는다. */
export function stageScript(worlds: Readonly<Record<string, StageScene>>): string {
  if (hash === '') {
    throw new Error('3D 장면의 코드를 아직 묶지 않았습니다(prepareStage).');
  }
  const data = JSON.stringify(worlds).replaceAll('<', '\\u003c');
  return `<script>window.__WORLDS=${data}</script>\n<script src="${assetUrl(STAGE_JS)}" data-hash="${hash}"></script>`;
}
