import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { DEFAULT_IGNORES, forgesteadLint, LINT_RULES } from '../src/lint/eslint.ts';

/** 네 저장소가 함께 쓰는 포맷, 린트 설정(`src/lint/`). */

const ROOT = join(import.meta.dir, '..');

describe('ESLint 설정', () => {
  test('세 규칙과 넘긴 파서, 플러그인을 싣고, 뺄 경로를 기본 뒤에 붙인다', () => {
    const parser = { name: 'parser' };
    const simpleImportSort = { name: 'plugin' };
    const [ignores, main] = forgesteadLint({ parser, simpleImportSort }, { ignores: ['server/static/**'] });
    expect(ignores).toEqual({ ignores: [...DEFAULT_IGNORES, 'server/static/**'] });
    expect(main).toMatchObject({
      files: ['**/*.ts', '**/*.tsx'],
      languageOptions: { parser },
      plugins: { 'simple-import-sort': simpleImportSort },
      rules: { curly: ['error', 'all'], 'simple-import-sort/imports': 'error', 'simple-import-sort/exports': 'error' },
    });
    expect(Object.keys(LINT_RULES)).toHaveLength(3);
  });

  test('설정 파일은 아무것도 가져오지 않는다(제품이 플러그인을 넘긴다)', () => {
    const text = readFileSync(join(ROOT, 'src/lint/eslint.ts'), 'utf8');
    expect(text).not.toMatch(/^\s*import\s/m);
  });
});

describe('Prettier 설정', () => {
  test('작은따옴표, 2칸, 140자, 끝 쉼표, LF', () => {
    const config = JSON.parse(readFileSync(join(ROOT, 'src/lint/prettier.json'), 'utf8')) as Record<string, unknown>;
    expect(config).toMatchObject({
      singleQuote: true,
      tabWidth: 2,
      useTabs: false,
      printWidth: 140,
      trailingComma: 'all',
      endOfLine: 'lf',
    });
  });

  test('core 자신도 같은 설정을 쓴다', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { prettier?: string };
    expect(pkg.prettier).toBe('./src/lint/prettier.json');
  });
});
