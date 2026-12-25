import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from 'bun:test';

/**
 * 화면과 함께 쓰는 폴더(`src/api`)의 약속. 화면 빌드(`web/`)가 이 폴더의 파일을 경로 별칭 `@api` 로 그대로 묶으므로,
 * 서버 모듈(Bun, DB, Hono)을 가져오면 화면 묶음에 딸려 들어간다.
 */
const API_DIR = join(import.meta.dir, '../src/api');
const IMPORT_SPEC = /\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm;
/** 공통 코어의 응답 폴더. 화면과 함께 쓰는 타입과 작은 표(플랫폼 표 `PLATFORMS`)만 있고 아무것도 가져오지 않는다. */
const CORE_API = /^@forgestead\/agent-core\/api\/[\w-]+\.ts$/;

function specsOf(src: string): string[] {
  return [...src.matchAll(IMPORT_SPEC)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
}

function apiFiles(): string[] {
  return readdirSync(API_DIR).filter((f) => f.endsWith('.ts'));
}

test('src/api 의 파일은 같은 폴더의 파일과 공통 코어의 응답 파일만 가져온다', () => {
  const files = apiFiles();
  expect(files.length).toBeGreaterThan(0);
  const bad: string[] = [];
  for (const f of files) {
    for (const spec of specsOf(readFileSync(join(API_DIR, f), 'utf8'))) {
      if (!/^\.\/[\w-]+\.ts$/.test(spec) && !CORE_API.test(spec)) {
        bad.push(`${f}: ${spec}`);
      }
    }
  }
  expect(bad).toEqual([]);
});

test('가져오는 공통 코어의 응답 파일은 아무것도 가져오지 않는다', () => {
  const core = new Set<string>();
  for (const f of apiFiles()) {
    for (const spec of specsOf(readFileSync(join(API_DIR, f), 'utf8'))) {
      if (CORE_API.test(spec)) {
        core.add(spec);
      }
    }
  }
  expect([...core].sort()).toEqual([
    '@forgestead/agent-core/api/auto.ts',
    '@forgestead/agent-core/api/jobs.ts',
    '@forgestead/agent-core/api/maintain.ts',
    '@forgestead/agent-core/api/peers.ts',
  ]);
  const bad: string[] = [];
  for (const spec of core) {
    const imports = specsOf(readFileSync(Bun.resolveSync(spec, API_DIR), 'utf8'));
    if (imports.length > 0) {
      bad.push(`${spec}: ${imports.join(', ')}`);
    }
  }
  expect(bad).toEqual([]);
});
