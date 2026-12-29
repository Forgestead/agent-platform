/** 임시 폴더의 원격 저장소와 git. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import { copyTree } from '../issue-eval/copy-tree.ts';
import { seedChecks } from './checks-seed.ts';
import { seedContext7 } from './context7-seed.ts';
import { seedDocs } from './docs-seed.ts';
import { CHECKS, CONTEXT7, DOCS, EVAL, PYTHON } from './options.ts';
import { seedPython } from './python-seed.ts';

// 링크를 푼 경로로 쓴다. macOS 의 `/var` 는 `/private/var` 의 링크라, 섞이면 작업 폴더 안으로 묶은 허용 규칙이 맞지 않는다
export const root = mkdtempSync(join(realpathSync(tmpdir()), 'dev-agent-issue-smoke-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));

export function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(['git', '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', ...args], { cwd, env: cleanEnv() });
  if (r.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} 실패: ${r.stderr.toString()}`);
  }
  return r.stdout.toString();
}

/** git 이 0 으로 끝나는가(출력은 보지 않는다). */
export function gitOk(cwd: string, ...args: string[]): boolean {
  return Bun.spawnSync(['git', ...args], { cwd, env: cleanEnv() }).exitCode === 0;
}

// ── 원격 저장소(bare): 오타가 든 파일 하나 + 바깥 액션으로 검사하는 워크플로(자동화를 끈 1~3 은 CI 를 읽지 않는다)
export const seed = join(root, 'seed');
export const origin = join(root, 'origin.git');
/** `--docs` 의 PC 문서 폴더(저장소 밖). */
export const pcDocs = join(root, 'team-docs');
mkdirSync(seed);
if (EVAL === null) {
  seedDemo();
} else {
  copyTree(EVAL.repo, seed);
}
git(seed, 'init', '-q', '-b', 'main');
git(seed, 'add', '.');
git(seed, 'commit', '-q', '-m', 'init');
git(root, 'clone', '-q', '--bare', seed, origin);

function seedDemo(): void {
  if (PYTHON) {
    writeFileSync(join(seed, 'README.md'), '# demo\n\n인사말을 만드는 작은 모듈.\n');
    seedPython(seed, join(root, 'source-policy'));
    return;
  }
  writeFileSync(join(seed, 'greet.js'), "function greet(name) {\n  return 'Helo, ' + name + '!';\n}\n\nmodule.exports = { greet };\n");
  writeFileSync(join(seed, 'README.md'), '# demo\n\n인사말을 만드는 작은 모듈.\n');
  mkdirSync(join(seed, '.github', 'workflows'), { recursive: true });
  writeFileSync(
    join(seed, '.github', 'workflows', 'ci.yml'),
    'name: ci\non: pull_request\njobs:\n  policy:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          fetch-depth: 0\n' +
      '      - uses: acme/source-policy@v3\n',
  );
  if (DOCS) {
    seedDocs(seed, pcDocs);
  }
  if (CONTEXT7) {
    seedContext7(seed);
  }
  if (CHECKS) {
    seedChecks(seed, join(root, 'source-policy'));
  }
}
