import { dirname, resolve } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { killTree } from '@forgestead/agent-core/platform/process-tree.ts';

import type { MaintainConfig } from '../config/maintain.ts';
import { isSourceRepo } from './maintain.ts';

/** 저장소 찾기와 상한 있는 명령 실행(git). */

export const GIT_TIMEOUT_MS = 20_000;

/** git 실행 결과. */
export interface GitOut {
  readonly exit: number;
  readonly out: string;
  readonly err: string;
}

/** 저장소에서 git 을 돌린다(시험에서 바꿔 끼운다). */
export type GitFn = (repo: string, timeoutMs: number, args: readonly string[]) => Promise<GitOut>;

/** 저장소 찾기 결과: 저장소 경로 또는 꺼진 이유. */
export function locateRepo(
  config: Pick<MaintainConfig, 'enabled' | 'repoDir'>,
  home: string,
): { repo: string | null; reason: string | null } {
  if (!config.enabled) {
    return { repo: null, reason: '꺼져 있습니다(MAINTAIN_ENABLED=false).' };
  }
  if (config.repoDir !== null) {
    const dir = resolve(config.repoDir);
    return isSourceRepo(dir)
      ? { repo: dir, reason: null }
      : { repo: null, reason: `MAINTAIN_REPO_DIR(${dir}) 가 플랫폼 소스 저장소가 아닙니다(.git · server/src/main.ts 필요).` };
  }
  // `bun run dev` 는 server/ 에서 돈다 — 홈 그 자체와 그 위 폴더를 본다
  for (const dir of [resolve(home), dirname(resolve(home))]) {
    if (isSourceRepo(dir)) {
      return { repo: dir, reason: null };
    }
  }
  return {
    repo: null,
    reason: '실행 위치에 플랫폼 소스 저장소가 없습니다. 소스를 받아 둔 경로를 .env 의 MAINTAIN_REPO_DIR 에 지정하면 켜집니다.',
  };
}

/** 상한을 넘긴 명령을 죽인 뒤 출력이 닫히기를 기다리는 시간. 지나면 기다리지 않고 실패로 끝낸다. */
const GIVE_UP_MS = 2000;

/**
 * 명령을 돌려 종료 코드와 출력을 받는다. 상한을 넘기면 **프로세스 트리째** 죽이고, 출력이 닫히기를 잠깐만 기다린 뒤 실패로 끝낸다 —
 * git 이 띄운 자손(ssh·git-remote-https·자격 증명 도우미)이 출력 파이프를 붙잡고 있으면 git 만 죽여서는 기다림이 끝나지 않는다
 * (그러면 「푸시」가 영영 돌아오지 않는다 — PR #10 리뷰).
 */
export async function runCommand(
  cmd: readonly string[],
  cwd: string,
  env: Record<string, string>,
  timeoutMs: number,
  label: string,
): Promise<GitOut> {
  const child = Bun.spawn([...cmd], { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  let timedOut = false;
  let giveUp: (() => void) | null = null;
  const gaveUp = new Promise<'gave-up'>((resolve) => (giveUp = () => resolve('gave-up')));
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
    void killTree(child.pid);
    graceTimer = setTimeout(() => giveUp?.(), GIVE_UP_MS);
  }, timeoutMs);
  try {
    const done = await Promise.race([
      Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]),
      gaveUp,
    ]);
    if (timedOut || done === 'gave-up') {
      throw new Error(`${label} 타임아웃(${Math.floor(timeoutMs / 1000)}초)`);
    }
    const [out, err, exit] = done;
    return { exit, out, err };
  } finally {
    clearTimeout(timer);
    if (graceTimer !== null) {
      clearTimeout(graceTimer);
    }
  }
}

/** 자식 환경을 정리하고 git 을 돌린다. 자격 증명을 묻지 않고 실패하게 하고, 상한을 넘기면 죽인다. */
export const runGit: GitFn = (repo, timeoutMs, args) =>
  runCommand(
    ['git', '-c', 'core.quotepath=false', '-c', 'core.longpaths=true', ...args],
    repo,
    {
      ...cleanEnv(),
      GIT_TERMINAL_PROMPT: '0', // 자격 증명이 없으면 묻지 말고 실패
      GCM_INTERACTIVE: 'never',
      LC_ALL: 'C.UTF-8',
      GIT_OPTIONAL_LOCKS: '0', // 상태 조회가 세션의 git 작업과 인덱스 잠금을 다투지 않게
    },
    timeoutMs,
    `git ${args[0]}`,
  );
