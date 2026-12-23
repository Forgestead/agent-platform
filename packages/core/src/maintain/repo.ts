import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import type { ActionResult, MaintainStatus } from '../api/maintain.ts';
import { log } from '../log.ts';
import { cleanEnv } from '../platform/child-env.ts';
import { killTree } from '../platform/process-tree.ts';

/** 플랫폼의 소스 저장소 찾기, 상태 읽기, 올리기. dev-agent `maintain/{maintain,service}.ts` 에서 옮겼다. */

const GIT_TIMEOUT_MS = 20_000;
const PUSH_TIMEOUT_MS = 90_000;
/** 상한을 넘긴 명령을 죽인 뒤 출력이 닫히기를 기다리는 시간. */
const GIVE_UP_MS = 2000;

export interface GitOut {
  readonly exit: number;
  readonly out: string;
  readonly err: string;
}

/** 저장소에서 git 을 돌린다(시험이 바꾼다). */
export type GitFn = (repo: string, timeoutMs: number, args: readonly string[]) => Promise<GitOut>;

/**
 * `dir` 이 git 저장소의 루트이거나, 합친 저장소(`package.json` 에 `workspaces`)의 `apps/<제품>` 인가.
 * 아무 상위 폴더의 `.git` 이나 받으면 홈 폴더를 git 으로 관리하는 PC 에서 그 저장소를 고치게 된다.
 */
export function inSourceTree(dir: string): boolean {
  if (existsSync(join(dir, '.git'))) {
    return true;
  }
  const root = dirname(dirname(resolve(dir)));
  const pkg = join(root, 'package.json');
  if (!existsSync(join(root, '.git')) || !existsSync(pkg)) {
    return false;
  }
  return Array.isArray((JSON.parse(readFileSync(pkg, 'utf8')) as { workspaces?: unknown }).workspaces);
}

/** 이 제품의 소스 저장소인가: 소스 저장소 안이고 `server/package.json` 의 이름이 제품의 서버 패키지다. */
export function isSourceRepo(dir: string, serverPackage: string): boolean {
  try {
    if (!inSourceTree(dir) || !existsSync(join(dir, 'server', 'src', 'main.ts'))) {
      return false;
    }
    const pkg = JSON.parse(readFileSync(join(dir, 'server', 'package.json'), 'utf8')) as { name?: unknown };
    return pkg.name === serverPackage;
  } catch {
    return false;
  }
}

export interface LocateRepoOptions {
  /** 홈(실행한 폴더). */
  readonly home: string;
  /** 설정에 적은 저장소 경로. null 이면 홈과 그 위 폴더에서 찾는다. */
  readonly repoDir: string | null;
  /** 서버 패키지 이름(예: `research-agent-server`). */
  readonly serverPackage: string;
  /** 저장소 경로를 적는 설정 키(안내 글에 쓴다). */
  readonly envKey: string;
}

/** 저장소를 찾는다. 없으면 까닭을 돌려준다(버튼이 숨는다). */
export function locateRepo(o: LocateRepoOptions): { readonly repo: string } | { readonly reason: string } {
  if (o.repoDir !== null) {
    const dir = resolve(o.home, o.repoDir);
    return isSourceRepo(dir, o.serverPackage) ? { repo: dir } : { reason: `${o.envKey}(${dir}) 가 이 플랫폼의 소스 저장소가 아닙니다.` };
  }
  // `bun run dev` 는 server/ 에서 돈다. 홈 자신과 그 위 폴더를 본다
  for (const dir of [resolve(o.home), dirname(resolve(o.home))]) {
    if (isSourceRepo(dir, o.serverPackage)) {
      return { repo: dir };
    }
  }
  return { reason: `실행 위치에 소스 저장소가 없습니다. 소스를 받아 둔 경로를 .env 의 ${o.envKey} 에 적으면 켜집니다.` };
}

/** `git status --porcelain=v1 -b` 를 읽은 것. */
export interface RepoState {
  readonly branch: string;
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  /** 따라가던 원격 브랜치가 지워졌다(병합 뒤 삭제). 올릴 커밋이 있어도 `ahead` 가 0 으로 나온다. */
  readonly gone: boolean;
  readonly files: readonly string[];
}

const HEAD_LINE = /^## (?:No commits yet on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.+)])?$/;

/** 첫 줄 `## main...origin/main [ahead 2, behind 1]` 과 변경 파일 줄(`XY 경로`). */
export function parseStatus(porcelain: string): RepoState {
  let head: Omit<RepoState, 'files'> = { branch: '', upstream: null, ahead: 0, behind: 0, gone: false };
  const files: string[] = [];
  for (const raw of porcelain.split('\n')) {
    const line = raw.trimEnd();
    if (line === '') {
      continue;
    }
    if (!line.startsWith('## ')) {
      files.push(line.length > 3 ? line.slice(3) : line);
      continue;
    }
    const m = HEAD_LINE.exec(line);
    if (m !== null) {
      const marks = m[3] ?? '';
      head = {
        branch: m[1]!,
        upstream: m[2] ?? null,
        ahead: Number(/ahead (\d+)/.exec(marks)?.[1] ?? 0),
        behind: Number(/behind (\d+)/.exec(marks)?.[1] ?? 0),
        gone: /\bgone\b/.test(marks),
      };
    }
  }
  return { ...head, files };
}

/** 브랜치에 있고, 따라가는 원격 브랜치가 없거나 지워졌거나 앞서 있으면 올릴 것이 있다. */
export function canPush(s: RepoState): boolean {
  return onBranch(s) && (s.upstream === null || s.gone || s.ahead > 0);
}

function onBranch(s: RepoState): boolean {
  return s.branch !== '' && !s.branch.startsWith('HEAD');
}

/** 앞뒤 공백을 지우고 `max` 자를 넘으면 자른다. */
export function abbreviate(s: string, max: number): string {
  const t = s.trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

/** 저장소 상태 중 git 에서 읽는 부분. */
export type RepoStatus = Omit<Extract<MaintainStatus, { enabled: true }>, 'enabled' | 'busy' | 'restart'>;

const EMPTY: RepoStatus = {
  error: null,
  branch: '',
  upstream: null,
  ahead: 0,
  behind: 0,
  dirty: 0,
  files: [],
  head: '',
  unpushed: [],
  canPush: false,
};

export async function readRepoStatus(repo: string, git: GitFn): Promise<RepoStatus> {
  try {
    const st = await git(repo, GIT_TIMEOUT_MS, ['status', '--porcelain=v1', '-b']);
    if (st.exit !== 0) {
      return { ...EMPTY, error: abbreviate(st.err, 300) };
    }
    const s = parseStatus(st.out);
    const head = await git(repo, GIT_TIMEOUT_MS, ['log', '-1', '--format=%h %s']);
    const ahead = s.ahead > 0 ? await git(repo, GIT_TIMEOUT_MS, ['log', '--format=%h %s', '@{u}..HEAD']) : null;
    return {
      error: null,
      branch: s.branch,
      upstream: s.upstream,
      ahead: s.ahead,
      behind: s.behind,
      dirty: s.files.length,
      files: s.files.slice(0, 30),
      head: head.exit === 0 ? head.out.trim() : '',
      unpushed:
        ahead?.exit === 0
          ? ahead.out
              .split('\n')
              .filter((l) => l.trim() !== '')
              .slice(0, 20)
          : [],
      canPush: canPush(s),
    };
  } catch (e) {
    return { ...EMPTY, error: abbreviate(messageOf(e), 300) };
  }
}

/** 지금 브랜치의 커밋을 origin 으로 올린다(강제 푸시 없음). 세션이 아니라 사람이 버튼으로 부른다. */
export async function pushRepo(repo: string, git: GitFn): Promise<ActionResult> {
  try {
    const st = await git(repo, GIT_TIMEOUT_MS, ['status', '--porcelain=v1', '-b']);
    if (st.exit !== 0) {
      return { ok: false, result: `git status 실패: ${abbreviate(st.err, 300)}` };
    }
    const s = parseStatus(st.out);
    if (!onBranch(s)) {
      return { ok: false, result: '브랜치에 있지 않습니다(detached HEAD). 터미널에서 확인하세요.' };
    }
    if (!canPush(s)) {
      return { ok: false, result: '올릴 커밋이 없습니다.' };
    }
    const p = await git(repo, PUSH_TIMEOUT_MS, ['push', '-u', 'origin', s.branch]);
    if (p.exit !== 0) {
      const text = `${p.err.trim()}\n${p.out.trim()}`.trim();
      log.warn(`플랫폼 저장소 푸시 실패(exit=${p.exit}): ${abbreviate(text, 400)}`);
      return { ok: false, result: `푸시 실패: ${abbreviate(text, 600)}` };
    }
    log.info(`플랫폼 저장소 푸시: ${s.branch} (${s.ahead}건)`);
    return { ok: true, result: `${s.branch} 브랜치를 origin 에 올렸습니다${s.ahead > 0 ? `(커밋 ${s.ahead}건)` : ''}.` };
  } catch (e) {
    return { ok: false, result: `푸시 실패: ${abbreviate(messageOf(e), 400)}` };
  }
}

/** git 을 돌린다. 자격 증명을 묻지 않고 실패하게 하고, 상한을 넘기면 프로세스 트리째 죽인다. */
export const runGit: GitFn = (repo, timeoutMs, args) =>
  runCommand(
    ['git', '-c', 'core.quotepath=false', '-c', 'core.longpaths=true', ...args],
    repo,
    {
      ...cleanEnv(),
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
      LC_ALL: 'C.UTF-8',
      // 상태 조회가 세션의 git 작업과 인덱스 잠금을 다투지 않게
      GIT_OPTIONAL_LOCKS: '0',
    },
    timeoutMs,
    `git ${args[0]}`,
  );

/**
 * 명령을 돌려 종료 코드와 출력을 받는다. 상한을 넘기면 트리째 죽이고, 출력이 닫히기를 잠깐만 기다린 뒤 던진다.
 * git 이 띄운 자손(ssh, git-remote-https)이 출력 파이프를 붙잡으면 git 만 죽여서는 기다림이 끝나지 않는다(dev PR 10).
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
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let giveUp: () => void = () => {};
  const gaveUp = new Promise<null>((done) => {
    giveUp = () => done(null);
  });
  const timer = setTimeout(() => {
    timedOut = true;
    void killTree(child.pid);
    graceTimer = setTimeout(giveUp, GIVE_UP_MS);
  }, timeoutMs);
  try {
    const done = await Promise.race([
      Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]),
      gaveUp,
    ]);
    if (timedOut || done === null) {
      throw new Error(`${label} 타임아웃(${Math.floor(timeoutMs / 1000)}초)`);
    }
    const [out, err, exit] = done;
    return { exit, out, err };
  } finally {
    clearTimeout(timer);
    clearTimeout(graceTimer);
  }
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
