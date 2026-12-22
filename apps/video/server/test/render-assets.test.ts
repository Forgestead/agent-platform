import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'bun:test';

import { assetUrl, extractAssets, FONT_WEIGHTS, fontAsset, KATEX_CSS, renderAssetFiles } from '../src/render/assets.ts';

test('렌더러 파일: 실행 파일에 넣을 글꼴과 수식 파일이 모두 있고, CSS 가 가리키는 woff2 가 빠지지 않는다', () => {
  const files = renderAssetFiles();
  expect(Object.values(files).filter((f) => !existsSync(f))).toEqual([]);
  for (const name of Object.keys(FONT_WEIGHTS)) {
    expect(files).toHaveProperty([fontAsset(name)]);
  }
  const css = readFileSync(files[KATEX_CSS]!, 'utf8');
  const wanted = [...css.matchAll(/url\((fonts\/[^)]+\.woff2)\)/g)].map((m) => `katex/${m[1]}`);
  expect(wanted.length).toBeGreaterThan(0);
  expect(wanted.filter((name) => !(name in files))).toEqual([]);
});

test('렌더러 파일: 실행 파일에서는 하위 폴더를 지켜 임시 폴더에 푼다', () => {
  const files = renderAssetFiles();
  const dir = extractAssets(new Map(Object.entries(files)));
  try {
    expect(Object.keys(files).filter((name) => !existsSync(join(dir, name)))).toEqual([]);
    expect(readFileSync(join(dir, KATEX_CSS), 'utf8')).toBe(readFileSync(files[KATEX_CSS]!, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('렌더러 파일: 소스로 돌면 node_modules 의 파일 주소를 준다', () => {
  expect(existsSync(fileURLToPath(assetUrl(KATEX_CSS)))).toBe(true);
});
