import { lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { realPath, sameFile } from '@forgestead/agent-core/platform/real-path.ts';

import type { GitHubConfig } from '../config/github.ts';
import type { IssueConfig } from '../config/issue.ts';
import { GitCommits } from './git-commits.ts';
import { authEnv, type GitCommand, HARDENING } from './git-hardening.ts';
import { GitReads } from './git-reads.ts';
import { baseOf, redact, requireNoDotSegments, tampered } from './git-shared.ts';
import { GitWorktrees } from './git-worktrees.ts';

const TIMEOUT_MS = 10 * 60 * 1000;

const PROTECTED_BRANCHES = ['main', 'master', 'develop'];

export interface GitRunnerOptions {
  /** 저장소 clone 루트(절대 경로). */
  readonly workDir: string;
  readonly issue: Pick<IssueConfig, 'gitUserName' | 'gitUserEmail' | 'prefixes'>;
  readonly github: GitHubConfig;
  readonly timeoutMs?: number;
}

/** git 실행: 명령 만들기, 인증 환경변수, 상한, 저장소별 차례, worktree 무결성 확인. `GitRunner` 의 부품이 함께 쓴다. */
export class GitExec {
  readonly workDir: string;
  readonly issue: GitRunnerOptions['issue'];
  readonly github: GitHubConfig;
  readonly timeoutMs: number;
  /** 저장소(기준 clone 경로)마다 마지막으로 걸린 작업. 끝나면(실패해도) 다음 작업이 시작한다. */
  readonly queues = new Map<string, Promise<void>>();

  readonly trees: GitWorktrees;
  readonly commits: GitCommits;
  readonly reads: GitReads;

  constructor(options: GitRunnerOptions) {
    this.workDir = resolve(options.workDir);
    this.issue = options.issue;
    this.github = options.github;
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;

    this.trees = new GitWorktrees(this);
    this.commits = new GitCommits(this);
    this.reads = new GitReads(this);
  }

  /** 프로젝트 경로(`group/repo`) → 기준 clone 디렉터리. */
  repoDir(projectPath: string): string {
    requireNoDotSegments(projectPath, '프로젝트 경로');
    return join(this.workDir, projectPath.replace(/[^A-Za-z0-9._-]/g, '__'));
  }

  /** 이슈 세션 전용 작업트리 디렉터리: `<작업 디렉터리>/<project>__wt/issue-<번호>`. */
  sessionDir(projectPath: string, iid: number): string {
    return join(`${this.repoDir(projectPath)}__wt`, `issue-${iid}`);
  }

  /** 참고 저장소(읽기 전용) worktree 위치: `<작업 디렉터리>/<project>__ref/<branch>`. 세션과 무관하게 함께 쓰고 지우지 않는다. */
  referenceDir(projectPath: string, branch: string): string {
    requireNoDotSegments(branch, '브랜치 이름');
    return join(`${this.repoDir(projectPath)}__ref`, branch.replaceAll('/', '_'));
  }

  /**
   * 컨벤션 브랜치 이름 `{유형}/{이슈 번호}`. 유형은 허용 접두어 중 하나여야 하고, 아니면 fix.
   * 보통 작업은 프로젝트의 개발 브랜치, hotfix 는 배포 브랜치에서 갈라진다(기준은 `IssueAgentService` 가 정한다). 예: `fix/12`, `hotfix/12`.
   */
  branchName(workType: string | null | undefined, issueNumber: number): string {
    const allowed = this.issue.prefixes;
    let type = (workType ?? '').trim().toLowerCase();
    if (!allowed.includes(type)) {
      type = allowed.includes('fix') ? 'fix' : (allowed[0] ?? 'fix');
    }
    return `${type}/${issueNumber}`;
  }

  /** 푸시해도 되는 브랜치인지: 허용 접두어로 시작하고 main·master·develop 같은 기준 브랜치가 아니어야 한다. */
  isPushable(branch: string | null | undefined): boolean {
    if (branch == null || branch.trim() === '') {
      return false;
    }
    if (PROTECTED_BRANCHES.includes(branch.toLowerCase())) {
      return false;
    }
    return this.issue.prefixes.some((p) => branch.startsWith(`${p}/`) && branch.length > p.length + 1);
  }

  requirePushable(branch: string): void {
    if (!this.isPushable(branch)) {
      throw new Error(`허용되지 않은 브랜치 이름(컨벤션 접두어 [${this.issue.prefixes.join(', ')}]/… 만, 기준 브랜치 금지): ${branch}`);
    }
  }

  /**
   * 플랫폼이 만든 세션·참고 worktree 의 `.git` 파일이 기준 clone 의 `worktrees/<이름>` 을 가리키는지 확인한다.
   * 에이전트가 `.git` 을 디렉터리로 바꾸거나 다른 gitdir 로 돌리면(설정·훅·필터를 심으려는 시도) 예외로 막는다.
   * 기준 clone 처럼 worktree 디렉터리가 아닌 곳은 확인하지 않는다(에이전트가 편집하는 곳이 아니다).
   */
  verifyWorktree(dir: string): void {
    const base = baseOf(dir);
    if (base === null) {
      return;
    }
    const gitFile = join(dir, '.git');
    let isFile = false;
    try {
      isFile = lstatSync(gitFile).isFile(); // 링크를 따라가지 않는다
    } catch {
      isFile = false;
    }
    if (!isFile) {
      throw tampered(dir, '.git 이 파일이 아님');
    }
    let content: string;
    let adminDir: string;
    let insideBase: boolean;
    let pointsBack: boolean;
    try {
      content = readFileSync(gitFile, 'utf8').trim();
    } catch {
      throw tampered(dir, '확인 실패');
    }
    if (!content.startsWith('gitdir:') || content.includes('\n')) {
      throw tampered(dir, '.git 파일 형식');
    }
    // 경로를 글자로 비교하지 않는다: git 이 적은 경로와 플랫폼이 아는 경로는 같은 폴더여도 글자가 다를 수 있다
    // (Windows 의 짧은 이름·대소문자). `sameFile` 이 실제 경로와 파일 번호로 본다.
    try {
      const target = content.slice('gitdir:'.length).trim();
      adminDir = realPath(isAbsolute(target) ? target : resolve(dir, target));
      insideBase = sameFile(dirname(adminDir), join(base, '.git', 'worktrees'));
    } catch {
      throw tampered(dir, '확인 실패');
    }
    if (!insideBase) {
      throw tampered(dir, 'gitdir이 기준 clone의 worktrees 밖');
    }
    try {
      pointsBack = sameFile(dirname(readFileSync(join(adminDir, 'gitdir'), 'utf8').trim()), dir);
    } catch {
      throw tampered(dir, '확인 실패');
    }
    if (!pointsBack) {
      throw tampered(dir, 'gitdir이 다른 worktree의 것');
    }
  }

  /** `changedFiles` 의 본문(확인 없음) — 차례(`serial`) 안에서 부른다. */
  async changed(dir: string): Promise<string[]> {
    const out: string[] = [];
    // `-z`: 항목을 NUL 로 나누고 이름을 그대로 준다. 줄 단위 출력은 한글 같은 이름을 `"\355\231\224…"` 로 바꿔 적어
    // (core.quotepath) 그 글자로는 파일을 찾을 수 없다 — 검사 대상에서 빠진다.
    const entries = (await this.run(dir, 'status', '--porcelain', '-z', '--untracked-files=all')).split('\0');
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (entry.length < 4) {
        continue;
      }
      out.push(entry.slice(3).replaceAll('\\', '/'));
      if (entry[0] === 'R' || entry[0] === 'C' || entry[1] === 'R' || entry[1] === 'C') {
        i++; // 이름이 바뀐 항목은 새 이름 다음 조각이 옛 이름이다
      }
    }
    return out;
  }

  /** 실행할 명령과 환경. `remote` 일 때만 인증 환경변수가 든다. */
  command(remote: boolean, args: readonly string[]): GitCommand {
    const env = cleanEnv();
    env.GIT_TERMINAL_PROMPT = '0';
    env.LC_ALL = 'C.UTF-8';
    delete env.GIT_EXTERNAL_DIFF;
    if (remote) {
      Object.assign(env, authEnv(this.github));
    }
    return { cmd: ['git', ...HARDENING, ...args], env };
  }

  /** 로컬 명령(인증 없음). */
  /** 같은 열쇠(기준 clone 경로)의 작업을 걸린 순서대로 하나씩 돌린다. 앞 작업의 실패는 다음 작업에 번지지 않는다. */
  serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const result = (this.queues.get(key) ?? Promise.resolve()).then(work);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(key, tail);
    void tail.then(() => {
      if (this.queues.get(key) === tail) {
        this.queues.delete(key); // 기다리는 작업이 없으면 비운다(저장소마다 쌓이지 않게)
      }
    });
    return result;
  }

  run(cwd: string, ...args: string[]): Promise<string> {
    return this.exec(cwd, false, args);
  }

  /** 원격 명령(clone·fetch·push·ls-remote): 인증 환경변수를 붙인다. */
  runRemote(cwd: string, ...args: string[]): Promise<string> {
    return this.exec(cwd, true, args);
  }

  async exec(cwd: string, remote: boolean, args: readonly string[]): Promise<string> {
    const { code, out, err } = await this.spawn(cwd, remote, args);
    if (code !== 0) {
      throw new Error(`git ${redact(args).join(' ')} 실패(exit=${code}): ${err.trim()}`);
    }
    return out;
  }

  /** 로컬 명령을 돌려 종료 코드와 출력을 돌려준다(0 이 아니어도 던지지 않는다 — 종료 코드가 답인 명령용). 실행 실패·상한은 예외. */
  execCode(cwd: string, args: readonly string[]): Promise<{ code: number; out: string }> {
    return this.spawn(cwd, false, args);
  }

  /**
   * 로컬 명령의 표준 출력 바이트 수만 센다(내용은 버린다). `max` 를 넘으면 그 자리에서 명령을 죽이고 null.
   * 실패(0 이 아닌 종료)·상한은 예외.
   */
  async countBytes(cwd: string, args: readonly string[], max: number): Promise<number | null> {
    const { cmd, env } = this.command(false, args);
    let child: Bun.Subprocess<'ignore', 'pipe', 'pipe'>;
    try {
      child = Bun.spawn(cmd, { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
    } catch (e) {
      throw new Error(`git 실행 실패: ${(e as Error).message}`);
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, this.timeoutMs);
    try {
      const err = new Response(child.stderr).text();
      let bytes = 0;
      let over = false;
      for await (const chunk of child.stdout) {
        bytes += chunk.byteLength;
        if (bytes > max) {
          over = true;
          child.kill('SIGKILL');
          break;
        }
      }
      const code = await child.exited;
      const errText = await err;
      if (timedOut) {
        throw new Error(`git 타임아웃: ${redact(args).join(' ')}`);
      }
      if (over) {
        return null;
      }
      if (code !== 0) {
        throw new Error(`git ${redact(args).join(' ')} 실패(exit=${code}): ${errText.trim()}`);
      }
      return bytes;
    } finally {
      clearTimeout(timer);
    }
  }

  /** `input` 을 주면 표준 입력으로 넣는다(`patch-id` 처럼 입력을 읽는 명령). */
  async spawn(
    cwd: string,
    remote: boolean,
    args: readonly string[],
    input: string | null = null,
    extraEnv: Readonly<Record<string, string>> = {},
  ): Promise<{ code: number; out: string; err: string }> {
    const { cmd, env } = this.command(remote, args);
    Object.assign(env, extraEnv);
    let child: Bun.Subprocess<'ignore' | Uint8Array, 'pipe', 'pipe'>;
    try {
      child = Bun.spawn(cmd, {
        cwd,
        env,
        stdin: input === null ? 'ignore' : new TextEncoder().encode(input),
        stdout: 'pipe',
        stderr: 'pipe',
      });
    } catch (e) {
      throw new Error(`git 실행 실패: ${(e as Error).message}`);
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, this.timeoutMs);
    try {
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      if (timedOut) {
        throw new Error(`git 타임아웃: ${redact(args).join(' ')}`);
      }
      return { code, out, err };
    } finally {
      clearTimeout(timer);
    }
  }
}
