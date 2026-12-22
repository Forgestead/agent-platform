import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { embeddedFiles } from '@forgestead/agent-core/platform/embedded-files.ts';

/**
 * 장면 쪽이 읽는 글꼴(Pretendard)과 수식(KaTeX)의 파일. 소스로 돌면 `node_modules` 의 것을, 실행 파일이면 안에 넣은 것을
 * 임시 폴더에 풀어 쓴다. 실행 파일 안의 경로는 이 프로세스만 읽을 수 있어 브라우저에 그대로 줄 수 없다.
 */
export const KATEX_CSS = 'katex/katex.min.css';
const KATEX_FONTS = 'katex/fonts/';
/** 쓰는 굵기만(이름 -> font-weight). */
export const FONT_WEIGHTS = { Regular: 400, SemiBold: 600, Bold: 700, ExtraBold: 800 } as const;
export const fontAsset = (name: string) => `pretendard/Pretendard-${name}.woff2`;

/** 실행 파일에 넣을 파일(이름 -> 절대 경로). 빌드(`scripts/build.ts`)와 소스 실행이 함께 쓴다. */
export function renderAssetFiles(): Record<string, string> {
  const css = Bun.resolveSync('katex/dist/katex.min.css', import.meta.dir);
  const fonts = join(dirname(css), 'fonts');
  const pretendard = dirname(Bun.resolveSync('pretendard/dist/web/static/woff2/Pretendard-Regular.woff2', import.meta.dir));
  return {
    [KATEX_CSS]: css,
    // CSS 가 가리키는 세 형식 가운데 크롬이 고르는 woff2 만
    ...Object.fromEntries(
      readdirSync(fonts)
        .filter((f) => f.endsWith('.woff2'))
        .map((f) => [`${KATEX_FONTS}${f}`, join(fonts, f)]),
    ),
    ...Object.fromEntries(Object.keys(FONT_WEIGHTS).map((n) => [fontAsset(n), join(pretendard, `Pretendard-${n}.woff2`)])),
  };
}

let extracted: string | null = null;

/** 넣은 파일을 임시 폴더에 푼다(프로세스에서 한 번, 끝날 때 지운다). 하위 폴더를 지켜 CSS 의 상대 주소가 그대로 맞는다. */
export function extractAssets(files: ReadonlyMap<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'va-assets-'));
  for (const [name, path] of files) {
    const out = join(dir, name);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, readFileSync(path));
  }
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 브라우저가 읽을 수 있는 파일 주소(`file://…`). */
export function assetUrl(name: string): string {
  const embedded = embeddedFiles();
  if (embedded.size === 0) {
    return pathToFileURL(renderAssetFiles()[name]!).href;
  }
  extracted ??= extractAssets(embedded);
  return pathToFileURL(join(extracted, name)).href;
}
