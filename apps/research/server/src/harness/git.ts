import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { killTree } from '@forgestead/agent-core/platform/process-tree.ts';

/** 명령 하나의 결과. */
export interface ShResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/**
 * 명령을 돌려 출력을 모은다(셸을 거치지 않는 argv). 환경은 비밀을 뺀 것(core `cleanEnv`): git 은 자격 증명 도우미(키체인)로,
 * gh 는 자기 설정으로 인증한다. 상한이 지나면 자손까지 죽인다. 상한 타이머는 unref 하지 않는다(Windows 의 Bun 함정).
 */
export async function sh(cmd: readonly string[], cwd: string, timeoutMs = 120_000): Promise<ShResult> {
  let child: Bun.Subprocess<'ignore', 'pipe', 'pipe'>;
  try {
    child = Bun.spawn([...cmd], { cwd, env: cleanEnv(), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  } catch (e) {
    return { code: 127, out: '', err: e instanceof Error ? e.message : String(e) };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<ShResult>((resolve) => {
    timer = setTimeout(() => {
      void killTree(child.pid);
      resolve({ code: 124, out: '', err: `${cmd[0]} 이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다.` });
    }, timeoutMs);
  });
  const finished = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]).then(
    ([out, err, code]) => ({ code, out, err }),
  );
  try {
    return await Promise.race([finished, expired]);
  } finally {
    clearTimeout(timer);
  }
}

export interface CommitResult {
  readonly ok: boolean;
  readonly sha: string | null;
  /** 훅 출력(막힌 이유, 규칙 문장 변경 알림). */
  readonly output: string;
}

/** 하네스가 쓰는 git 동작. 시험은 가짜로 바꾼다. */
export interface GitOps {
  /** 저장소 훅(`.githooks`)이 있으면 `core.hooksPath` 를 켠다. 켰는지(이미 켜져 있었는지 포함) 돌려준다. */
  ensureHooks(root: string): Promise<boolean>;
  /** `origin/main` 을 받아 그 커밋을 돌려준다. */
  fetchMain(root: string): Promise<string>;
  addWorktree(root: string, path: string, branch: string, base: string): Promise<void>;
  removeWorktree(root: string, path: string): Promise<void>;
  /** 작업 트리에서 바뀐 파일(새 파일, 지운 파일 포함). */
  changedFiles(worktree: string): Promise<string[]>;
  /** 전부 스테이징하고 커밋한다. 훅이 돈다(건너뛰지 않는다, R9). */
  commitAll(worktree: string, message: string): Promise<CommitResult>;
  namesBetween(worktree: string, base: string, head: string): Promise<string[]>;
  /** 두 커밋 사이 diff(통계와 본문, 본문은 maxChars 에서 자른다). */
  diff(worktree: string, base: string, head: string, maxChars: number): Promise<string>;
  /** rev 의 파일 내용. 없으면 null. */
  show(worktree: string, rev: string, path: string): Promise<string | null>;
  push(worktree: string, branch: string): Promise<void>;
  /** origin 의 `owner/repo`. GitHub 가 아니면 null. */
  remoteSlug(root: string): Promise<string | null>;
}

async function git(args: readonly string[], cwd: string, timeoutMs?: number): Promise<ShResult> {
  return sh(['git', ...args], cwd, timeoutMs);
}

async function must(args: readonly string[], cwd: string, timeoutMs?: number): Promise<string> {
  const r = await git(args, cwd, timeoutMs);
  if (r.code !== 0) {
    throw new Error(`git ${args[0]} 실패: ${(r.err || r.out).trim().slice(0, 1000)}`);
  }
  return r.out;
}

/** GitHub 원격 주소에서 `owner/repo`(https, ssh 꼴). */
export function parseGithubSlug(url: string): string | null {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m === null ? null : `${m[1]}/${m[2]}`;
}

/** `git status --porcelain -z` 에서 경로(이름 바꿈은 새 이름). */
export function parsePorcelain(out: string): string[] {
  const parts = out.split('\0').filter((p) => p !== '');
  const paths: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] ?? '';
    const status = entry.slice(0, 2);
    paths.push(entry.slice(3));
    if (status.startsWith('R') || status.startsWith('C')) {
      i++; // 다음 칸은 옛 이름
    }
  }
  return paths;
}

export class LocalGit implements GitOps {
  async ensureHooks(root: string): Promise<boolean> {
    if (!existsSync(join(root, '.githooks'))) {
      return false;
    }
    const current = (await git(['config', '--get', 'core.hooksPath'], root)).out.trim();
    if (current !== '.githooks') {
      await must(['config', 'core.hooksPath', '.githooks'], root);
    }
    return true;
  }

  async fetchMain(root: string): Promise<string> {
    await must(['fetch', '-q', 'origin', 'main'], root, 300_000);
    return (await must(['rev-parse', 'origin/main'], root)).trim();
  }

  async addWorktree(root: string, path: string, branch: string, base: string): Promise<void> {
    await must(['worktree', 'add', '-q', '-b', branch, path, base], root);
  }

  async removeWorktree(root: string, path: string): Promise<void> {
    await git(['worktree', 'remove', '--force', path], root);
    await git(['worktree', 'prune'], root);
  }

  async changedFiles(worktree: string): Promise<string[]> {
    return parsePorcelain(await must(['status', '--porcelain=v1', '-z', '--untracked-files=all'], worktree));
  }

  async commitAll(worktree: string, message: string): Promise<CommitResult> {
    await must(['add', '-A'], worktree);
    const r = await git(['commit', '-q', '-m', message], worktree, 300_000);
    const output = `${r.out}\n${r.err}`.trim();
    if (r.code !== 0) {
      // 훅이 막았으면 스테이징을 풀어 둔다(작업자가 고친 뒤 다시 add 한다)
      await git(['reset', '-q'], worktree);
      return { ok: false, sha: null, output };
    }
    return { ok: true, sha: (await must(['rev-parse', 'HEAD'], worktree)).trim(), output };
  }

  async namesBetween(worktree: string, base: string, head: string): Promise<string[]> {
    return (await must(['diff', '--name-only', `${base}..${head}`], worktree)).split('\n').filter((l) => l !== '');
  }

  async diff(worktree: string, base: string, head: string, maxChars: number): Promise<string> {
    const stat = await must(['diff', '--stat', `${base}..${head}`], worktree);
    const body = await must(['diff', `${base}..${head}`], worktree);
    const cut =
      body.length > maxChars
        ? `${body.slice(0, maxChars)}\n…(diff 가 길어 ${maxChars}자에서 잘랐습니다. 나머지는 파일을 직접 읽으세요)`
        : body;
    return `${stat}\n${cut}`;
  }

  async show(worktree: string, rev: string, path: string): Promise<string | null> {
    const r = await git(['show', `${rev}:${path}`], worktree);
    return r.code === 0 ? r.out : null;
  }

  async push(worktree: string, branch: string): Promise<void> {
    await must(['push', '-q', '-u', 'origin', branch], worktree, 300_000);
  }

  async remoteSlug(root: string): Promise<string | null> {
    const r = await git(['remote', 'get-url', 'origin'], root);
    return r.code === 0 ? parseGithubSlug(r.out) : null;
  }
}
