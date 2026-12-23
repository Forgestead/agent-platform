import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanEnv } from '../platform/child-env.ts';

/**
 * 제품의 `src/db/schema.ts` 변경으로 마이그레이션을 만든다. 제품의 `server/` 에서 `bun run db:generate <이름>` 으로 돌린다
 * (예: `bun run db:generate add_scene_tag`). drizzle-kit 과 `drizzle.config.ts` 는 제품의 것을 쓴다.
 *
 * 1. drizzle-kit 이 지난 스냅샷과 비교해 `src/db/migrations/<번호>_<이름>.sql` 을 만든다(바뀐 것이 없으면 만들지 않는다).
 * 2. 목록 `src/db/migrations/index.ts` 를 다시 쓴다 — SQL 을 코드가 가져와야 실행 파일 하나로 묶을 수 있다.
 */
const root = process.cwd();
const dir = resolve(root, 'src/db/migrations');

const name = process.argv[2];
if (name === undefined || !/^[a-z][a-z0-9_]*$/.test(name)) {
  console.error('이름을 영문 소문자·숫자·밑줄로 주세요. 예: bun run db:generate add_scene_tag');
  process.exit(1);
}

// 앱의 비밀값이 도구로 넘어가지 않게 환경은 cleanEnv 로, 자식 Bun 이 `.env` 를 스스로 읽지 않게 --no-env-file 로 띄운다
const kitBin = resolve(root, 'node_modules/drizzle-kit/bin.cjs');
const kit = Bun.spawnSync([process.execPath, '--no-env-file', kitBin, 'generate', '--name', name], {
  cwd: root,
  env: cleanEnv(),
  stdio: ['inherit', 'inherit', 'inherit'],
});
if (kit.exitCode !== 0) {
  process.exit(kit.exitCode ?? 1);
}

interface Journal {
  entries: { idx: number; tag: string }[];
}

const journal = JSON.parse(readFileSync(resolve(dir, 'meta/_journal.json'), 'utf8')) as Journal;
const entries = [...journal.entries].sort((a, b) => a.idx - b.idx);

const lines = [
  '// 만든 파일이다. 손으로 고치지 말고 `bun run db:generate <이름>` 을 돌린다.',
  "import type { Migration } from '@forgestead/agent-core/db/migrate.ts';",
  '',
  ...entries.map((e) => `import m${e.idx} from './${e.tag}.sql' with { type: 'text' };`),
  '',
  '/** 적용 순서대로. 이미 배포한 항목은 고치거나 지우지 않는다. */',
  'export const MIGRATIONS: readonly Migration[] = [',
  ...entries.map((e) => `  { tag: '${e.tag}', sql: m${e.idx} },`),
  '];',
  '',
];

writeFileSync(resolve(dir, 'index.ts'), lines.join('\n'), 'utf8');
console.log(`마이그레이션 ${entries.length}개 -> src/db/migrations/index.ts`);
