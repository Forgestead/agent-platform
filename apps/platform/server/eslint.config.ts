import { forgesteadLint } from '@forgestead/agent-core/lint/eslint.ts';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

export default forgesteadLint({ parser: tseslint.parser, simpleImportSort }, { ignores: ['static/**', 'dist/**'] });
