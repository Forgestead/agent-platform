/**
 * 네 저장소(core, dev, research, video)가 함께 쓰는 ESLint 설정 한 벌. 이 파일은 아무것도 가져오지 않는다 —
 * ESLint 와 플러그인은 각 저장소가 devDependencies 로 받아 넘긴다(core 의 peerDependencies 를 늘리지 않으려는 것).
 *
 * 규칙은 셋이다. 나머지 꼴(따옴표, 줄 길이, 들여쓰기)은 Prettier(`lint/prettier.json`)가 맡는다.
 * - `curly: all`: 중괄호 없는 if 를 쓰지 않는다.
 * - `simple-import-sort/imports`, `exports`: 가져오기 차례를 하나로(패키지와 `node:` 를 이름순, 그다음 상대 경로).
 *
 * 쓰는 법(저장소 루트의 `eslint.config.ts`, `bun --bun eslint .` 로 돌린다):
 *
 * ```ts
 * import simpleImportSort from 'eslint-plugin-simple-import-sort';
 * import tseslint from 'typescript-eslint';
 * import { forgesteadLint } from '@forgestead/agent-core/lint/eslint.ts';
 *
 * export default forgesteadLint({ parser: tseslint.parser, simpleImportSort }, { ignores: ['server/static/**'] });
 * ```
 */

export interface LintPlugins {
  /** `typescript-eslint` 의 `parser`. */
  readonly parser: unknown;
  /** `eslint-plugin-simple-import-sort` 의 기본 내보냄. */
  readonly simpleImportSort: unknown;
}

export interface LintOptions {
  /** 더 뺄 경로(glob). 빌드 결과, vendor 같은 것. */
  readonly ignores?: readonly string[];
}

/** 늘 빼는 것: 의존 폴더, 빌드 결과, 서브 에이전트의 작업트리. */
export const DEFAULT_IGNORES: readonly string[] = [
  '**/node_modules/**',
  '**/dist/**',
  '**/build/**',
  '**/.build/**',
  '.claude/worktrees/**',
];

/** 검사하는 파일. */
export const LINT_FILES: readonly string[] = ['**/*.ts', '**/*.tsx'];

/** 세 규칙. 시험(`test/lint.test.ts`)과 설정이 함께 쓴다. */
export const LINT_RULES = {
  curly: ['error', 'all'],
  'simple-import-sort/imports': 'error',
  'simple-import-sort/exports': 'error',
} as const;

/** ESLint flat config 배열. */
export function forgesteadLint(plugins: LintPlugins, options: LintOptions = {}): readonly Record<string, unknown>[] {
  return [
    { ignores: [...DEFAULT_IGNORES, ...(options.ignores ?? [])] },
    {
      files: [...LINT_FILES],
      languageOptions: { parser: plugins.parser, ecmaVersion: 'latest', sourceType: 'module' },
      plugins: { 'simple-import-sort': plugins.simpleImportSort },
      linterOptions: { reportUnusedDisableDirectives: 'error' },
      rules: LINT_RULES,
    },
  ];
}
