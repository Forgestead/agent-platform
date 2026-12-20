import { spawnSync } from 'node:child_process';
import { arch, platform } from 'node:os';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import type { RunInfo } from '../api/research.ts';

/** git 한 번에 기다리는 상한(ms). 큰 저장소의 `status` 가 실행 시작을 오래 붙잡지 않게. */
const GIT_TIMEOUT_MS = 5000;

/**
 * 실행을 시작할 때의 실행 환경: 프로젝트 폴더의 git 커밋, 추적 파일의 커밋하지 않은 변경, OS 와 CPU.
 * 셸 밖(서버)에서 잰다. git 이 없거나 저장소가 아니면 git 칸은 null 이고 실행은 그대로 간다.
 */
export function captureRunInfo(root: string): RunInfo {
  const head = git(root, ['rev-parse', '--verify', 'HEAD']);
  const status = head === null ? null : git(root, ['status', '--porcelain', '--untracked-files=no']);
  return {
    gitCommit: head === null || !/^[0-9a-f]{7,64}$/.test(head) ? null : head,
    gitDirty: status === null ? null : status !== '',
    platform: `${platform()} ${arch()}`,
  };
}

function git(cwd: string, args: readonly string[]): string | null {
  // 폴더의 .git/config 가 `status` 때 명령을 돌리게 하는 자리(fsmonitor)는 끈다
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', '-C', cwd, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    env: cleanEnv(),
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (r.error !== undefined || r.status !== 0) {
    return null;
  }
  return r.stdout.trim();
}
