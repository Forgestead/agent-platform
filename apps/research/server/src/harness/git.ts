import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { capture } from '@forgestead/agent-core/platform/capture.ts';

/** 명령 하나의 결과. */
export interface ShResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/**
 * 명령을 돌려 출력을 모은다(core `capture`: 셸을 거치지 않는 argv, 상한이 지나면 자손까지 죽인다). 환경은 비밀을 뺀 것이라
 * git 은 자격 증명 도우미(키체인)로, gh 는 자기 설정으로 인증한다. 띄우지 못하면 127, 상한을 넘기면 124 로 돌려준다.
 */
export async function sh(cmd: readonly string[], cwd: string, timeoutMs = 120_000): Promise<ShResult> {
  const r = await capture(cmd, timeoutMs, { cwd });
  switch (r.kind) {
    case 'done':
      return { code: r.code, out: r.out, err: r.err };
    case 'failed':
      return { code: 127, out: '', err: r.error.message };
    case 'timeout':
      return { code: 124, out: '', err: `${cmd[0]} 이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다.` };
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
  /** 브랜치 없이 그 커밋만 꺼낸 작업 트리. */
  addDetached(root: string, path: string, base: string): Promise<void>;
  removeWorktree(root: string, path: string): Promise<void>;
  /** 작업 트리에서 바뀐 파일(새 파일, 지운 파일 포함). */
  changedFiles(worktree: string): Promise<string[]>;
  /** 그 폴더들에서 git 이 무시하는 파일. */
  ignoredFiles(worktree: string, dirs: readonly string[]): Promise<string[]>;
  /** 그 자리에 두면 git 이 무시할 경로만 고른다. */
  wouldIgnore(worktree: string, paths: readonly string[]): Promise<string[]>;
  /** 전부 스테이징하고 커밋한다. 훅이 돈다(건너뛰지 않는다, R9). */
  commitAll(worktree: string, message: string): Promise<CommitResult>;
  namesBetween(worktree: string, base: string, head: string): Promise<string[]>;
  /** 두 커밋 사이 diff(통계와 본문, 본문은 maxChars 에서 자른다). */
  diff(worktree: string, base: string, head: string, maxChars: number): Promise<string>;
  /** rev 의 파일 내용. 없으면 null. */
  show(worktree: string, rev: string, path: string): Promise<string | null>;
  /** rev 의 커밋. 없으면 null. */
  resolve(root: string, rev: string): Promise<string | null>;
  /** 그 커밋에서 그 자리(폴더나 파일) 아래의 파일. */
  listFiles(root: string, rev: string, places: readonly string[]): Promise<string[]>;
  /** 그 커밋의 파일들을 zip 으로 묶어 `out` 에 쓴다. */
  archive(root: string, rev: string, paths: readonly string[], out: string): Promise<void>;
  /** 이 폴더에 아직 받지 않은 main 의 바뀐 파일. main 이 없으면 빈 목록. */
  notPulled(root: string): Promise<string[]>;
  /** 지금 커밋. */
  head(worktree: string): Promise<string>;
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

  async addDetached(root: string, path: string, base: string): Promise<void> {
    await must(['worktree', 'add', '-q', '--detach', path, base], root);
  }

  async removeWorktree(root: string, path: string): Promise<void> {
    await git(['worktree', 'remove', '--force', path], root);
    await git(['worktree', 'prune'], root);
  }

  async changedFiles(worktree: string): Promise<string[]> {
    return parsePorcelain(await must(['status', '--porcelain=v1', '-z', '--untracked-files=all'], worktree));
  }

  async ignoredFiles(worktree: string, dirs: readonly string[]): Promise<string[]> {
    const out = await must(['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', ...dirs], worktree);
    return out.split('\0').filter((p) => p !== '');
  }

  async wouldIgnore(worktree: string, paths: readonly string[]): Promise<string[]> {
    const found: string[] = [];
    // 인자 길이 상한에 걸리지 않게 나눠 묻는다. 하나도 무시하지 않으면 1 로 끝난다
    for (let i = 0; i < paths.length; i += 200) {
      const r = await git(['-c', 'core.quotePath=false', 'check-ignore', '--', ...paths.slice(i, i + 200)], worktree);
      if (r.code > 1) {
        throw new Error(`git check-ignore 실패: ${r.err.trim().slice(0, 300)}`);
      }
      found.push(...r.out.split('\n').filter((p) => p !== ''));
    }
    return found;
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

  async notPulled(root: string): Promise<string[]> {
    const r = await git(['-c', 'core.quotePath=false', 'diff', '--name-only', 'HEAD...origin/main'], root);
    return r.code === 0 ? r.out.split('\n').filter((l) => l !== '') : [];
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

  async resolve(root: string, rev: string): Promise<string | null> {
    const r = await git(['rev-parse', '--verify', '-q', `${rev}^{commit}`], root);
    return r.code === 0 ? r.out.trim() : null;
  }

  async listFiles(root: string, rev: string, places: readonly string[]): Promise<string[]> {
    // 폴더는 끝의 `/` 가 있든 없든 그 아래를 본다. 링크(120000)는 폴더 밖을 가리킬 수 있어 뺀다
    const out = await must(['ls-tree', '-r', '-z', rev, '--', ...places.map((p) => p.replace(/\/+$/, ''))], root);
    return out.split('\0').flatMap((l) => (l.startsWith('100') ? [l.slice(l.indexOf('\t') + 1)] : []));
  }

  async archive(root: string, rev: string, paths: readonly string[], out: string): Promise<void> {
    await must(['archive', '--format=zip', '-o', out, rev, '--', ...paths.map((p) => `:(literal)${p}`)], root);
  }

  async head(worktree: string): Promise<string> {
    return (await must(['rev-parse', 'HEAD'], worktree)).trim();
  }

  async push(worktree: string, branch: string): Promise<void> {
    await must(['push', '-q', '-u', 'origin', branch], worktree, 300_000);
  }

  async remoteSlug(root: string): Promise<string | null> {
    const r = await git(['remote', 'get-url', 'origin'], root);
    return r.code === 0 ? parseGithubSlug(r.out) : null;
  }
}
