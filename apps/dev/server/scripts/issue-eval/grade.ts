/** 고친 코드에 숨긴 시험을 넣고 돌려 채점한다. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isWindows, viaShell } from '@forgestead/agent-core/platform/os.ts';

import { runCheckCommand, tail } from '../../src/checks/run-command.ts';
import { copyTree } from './copy-tree.ts';
import type { EvalIssue } from './issues.ts';

export interface Grade {
  readonly passed: boolean;
  /** 처음 실패한 단계. 통과했으면 null. */
  readonly failedAt: string | null;
  readonly output: string;
}

/** 도구와 의존성 받기. 여기서 실패하면 답이 틀린 것인지 알 수 없어 채점하지 않는다. */
const PREPARE = '준비';

const npm = (name: string, ...args: string[]) => ({ name, command: viaShell('npm', ...args) });
const maven = (name: string, ...args: string[]) => ({
  name,
  command: [...(isWindows() ? viaShell('mvnw.cmd') : ['sh', 'mvnw']), '-B', '-q', ...args],
});
const NODE = [
  npm(PREPARE, 'install', '--no-audit', '--no-fund'),
  { name: '숨긴 시험', command: viaShell('npx', 'vitest', 'run', 'hidden-') },
];

const SPRING = [maven(PREPARE, '--version'), maven('숨긴 시험', '-Dtest=Hidden*', 'test'), maven('있던 시험', 'test')];
const VUE2 = [...NODE, npm('린트', 'run', 'lint'), npm('빌드', 'run', 'build'), npm('있던 시험', 'test')];

/** 스택마다 차례로 돌릴 것. 숨긴 시험이 먼저고, 그 저장소의 다른 검사도 통과해야 한다. */
const STEPS: Readonly<Record<string, readonly { readonly name: string; readonly command: readonly string[] }[]>> = {
  spring: SPRING,
  'spring-rules': SPRING,
  typescript: [...NODE, npm('타입 검사', 'run', 'typecheck'), npm('있던 시험', 'test')],
  vue2: VUE2,
  'vue2-rules': VUE2,
};

const TIMEOUT_MS = 5 * 60_000;

/** `overlay` 의 폴더를 차례로 덮은 `source` 를 임시 폴더에서 채점한다. `source` 는 건드리지 않는다. */
export async function grade(issue: EvalIssue, source: string, overlay: readonly string[] = []): Promise<Grade> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dev-agent-eval-')));
  try {
    for (const from of [source, ...overlay, issue.hidden]) {
      copyTree(from, dir);
    }
    for (const step of STEPS[issue.stack] ?? []) {
      const r = await runCheckCommand(step.command, {
        cwd: dir,
        timeoutMs: TIMEOUT_MS,
        aborted: () => false,
        env: { CI: 'true', NO_COLOR: '1' },
      });
      if (r.end === 'unavailable' || (step.name === PREPARE && r.code !== 0)) {
        throw new Error(`채점하지 못했습니다(${step.name}): ${tail(r.output, 20)}`);
      }
      if (r.code !== 0) {
        return { passed: false, failedAt: step.name, output: tail(r.output, 80) };
      }
    }
    return { passed: true, failedAt: null, output: '' };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
