import simpleImportSort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

import { forgesteadLint } from './src/lint/eslint.ts';

// 네 저장소가 함께 쓰는 설정(src/lint/eslint.ts). `bun run lint` 로 돌린다
export default forgesteadLint({ parser: tseslint.parser, simpleImportSort });
