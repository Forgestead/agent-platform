import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

import type { GitExec } from './git-exec.ts';
import { DIFF_SAFE } from './git-hardening.ts';
import { isDirectory, mkdirs, queueKey, redact, requireNoDotSegments } from './git-shared.ts';

/**
 * 원격 PR 브랜치와 맞춘 결과(§1-3 의 2). `local` 은 안 올린 변경(작업트리의 파일, 안 올린 커밋이 있으면 `(올리지 않은 커밋)`).
 * `foreign`: 받은 원격 머리(`remote`)가 아는 SHA 가 아니라 작업트리를 건드리지 않았다(N8).
 */
export type SyncResult =
  | { readonly result: 'ff' | 'reset' | 'failed'; readonly local: readonly string[] }
  | { readonly result: 'foreign'; readonly local: readonly string[]; readonly remote: string };

/** 로컬 검사용 임시 작업트리(§2-3): PR head 에 기준 브랜치를 커밋 없이 합쳐 둔 곳. `dispose` 가 지운다. */
export interface CheckTree {
  readonly dir: string;
  /** 기준 브랜치를 합치다 충돌했다(충돌 표시가 든 채 남는다). 충돌이 아닌 실패는 `checkTree` 가 던진다 */
  readonly conflicted: boolean;
  dispose(): Promise<void>;
}

/** 검사 관문의 작업트리: 수정 전 코드와 세션이 고친 코드를 번갈아 놓는다. 세션이 끝날 때까지 남겨 받아 둔 의존성을 다시 쓴다. */
export interface GateTree {
  readonly dir: string;
  /** 이번에 새로 만들었다(받아 둔 의존성이 없다). */
  readonly fresh: boolean;
  /** 수정 전 커밋(세션 HEAD 와 기준 브랜치의 merge-base). */
  readonly before: string;
  /** 세션 작업트리의 지금 내용(커밋하지 않은 것까지)을 담은 커밋. 어느 브랜치에도 달지 않는다. */
  readonly after: string;
  /** 둘 사이에 바뀐 파일(지운 파일과 옮긴 파일의 옛 이름도). */
  readonly changed: readonly string[];
  use(which: 'before' | 'after'): Promise<void>;
  /** 수정 전 코드에 이 파일들만 세션이 고친 것으로 놓는다(지운 파일은 지운다). */
  useTests(files: readonly string[]): Promise<void>;
}

/** 기준 clone 과 worktree(세션, 참고 저장소)를 만들고, 원격에 맞추고, 치운다. */
export class GitWorktrees {
  readonly #c: GitExec;

  constructor(c: GitExec) {
    this.#c = c;
  }

  /**
   * 세션 작업트리 준비: 기준 clone(처음 한 번) → fetch → 기존 worktree 제거 → `origin/<기본 브랜치>` 에서 새 worktree.
   * 돌려주는 값: 세션 디렉터리.
   */
  prepare(projectPath: string, httpUrl: string, defaultBranch: string, iid: number): Promise<string> {
    return this.#c.serial(this.#c.repoDir(projectPath), async () => {
      const base = await this.#ensureClone(projectPath, httpUrl, 'git clone');
      const dir = this.#c.sessionDir(projectPath, iid);
      await this.#cleanup(projectPath, iid);
      mkdirs(dirname(dir), 'worktree 디렉터리 생성 실패');
      await this.#c.run(base, 'worktree', 'add', '--force', '--detach', '--quiet', dir, `origin/${defaultBranch}`);
      return dir;
    });
  }

  /**
   * 참고 저장소 준비: 기준 clone(처음 한 번) → fetch → `origin/<branch>` 를 가리키는 detached worktree 를 만들거나 그 커밋으로 맞춘다.
   * 이슈 본문의 「참고 저장소」로 적힌 다른 프로젝트를 에이전트가 읽게 하는 용도. 돌려주는 값: worktree 디렉터리.
   */
  prepareReference(projectPath: string, httpUrl: string, branch: string): Promise<string> {
    const dir = this.#c.referenceDir(projectPath, branch);
    return this.#c.serial(this.#c.repoDir(projectPath), async () => {
      const base = await this.#ensureClone(projectPath, httpUrl, 'git clone(참고)');
      if (existsSync(join(dir, '.git'))) {
        this.#c.verifyWorktree(dir);
        await this.#c.run(dir, 'checkout', '--quiet', '--force', '--detach', `origin/${branch}`);
        await this.#c.run(dir, 'clean', '-fdq');
        return dir;
      }
      mkdirs(dirname(dir), '참고 worktree 디렉터리 생성 실패');
      await this.#c.run(base, 'worktree', 'prune');
      await this.#c.run(base, 'worktree', 'add', '--force', '--detach', '--quiet', dir, `origin/${branch}`);
      return dir;
    });
  }

  async #ensureClone(projectPath: string, httpUrl: string, what: string): Promise<string> {
    const base = this.#c.repoDir(projectPath);
    if (!isDirectory(join(base, '.git'))) {
      mkdirs(dirname(base), '작업 디렉터리 생성 실패');
      log.info(`${what} ${redact([httpUrl])[0]} -> ${base}`);
      await this.#c.runRemote(dirname(base), 'clone', '--quiet', httpUrl, basename(base));
    }
    await this.#c.runRemote(base, 'fetch', '--prune', '--quiet', 'origin');
    return base;
  }

  /** 참고 worktree 의 변경(수정·추가 파일). 에이전트가 읽기 전용 약속을 어겼는지 실행 뒤에 본다. */
  referenceChanges(dir: string): Promise<string> {
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      return (await this.#c.run(dir, 'status', '--porcelain')).trim();
    });
  }

  /** 참고 worktree 를 원래 커밋으로 되돌린다(변경 버림 + 추가 파일 삭제). */
  resetReference(dir: string): Promise<void> {
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      await this.#c.run(dir, 'checkout', '--quiet', '--force', '--', '.');
      await this.#c.run(dir, 'clean', '-fdq');
    });
  }

  async #cleanup(projectPath: string, iid: number): Promise<void> {
    const base = this.#c.repoDir(projectPath);
    const dir = this.#c.sessionDir(projectPath, iid);
    const hasBase = isDirectory(join(base, '.git'));
    // 로컬 검사의 임시 작업트리(`checkTree`) — 검사가 실패·재시작으로 끊겨 남은 것도 여기서 지운다(정한 것 (s))
    for (const check of [checkDir(dir), gateDir(dir)]) {
      if (!existsSync(check)) {
        continue;
      }
      if (hasBase) {
        await this.#c.run(base, 'worktree', 'remove', '--force', check).catch(() => undefined);
      }
      try {
        rmSync(check, { recursive: true, force: true });
      } catch (e) {
        log.warn(`임시 검사 작업트리 정리 실패 ${check}: ${(e as Error).message}`);
      }
    }
    if (hasBase) {
      try {
        await this.#c.run(base, 'worktree', 'prune');
        if (existsSync(dir)) {
          await this.#c.run(base, 'worktree', 'remove', '--force', dir);
        }
      } catch (e) {
        log.info(`worktree remove 실패(디렉터리 직접 삭제 시도): ${(e as Error).message}`);
      }
    }
    if (existsSync(dir)) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // 잠긴 파일이 있다 — 아래에서 비켜 둔다
      }
    }
    if (existsSync(dir)) {
      // Windows: gradle 데몬 등이 파일을 잠그고 있으면 지워지지 않는다 → 비켜 두어 다음 worktree add 가 막히지 않게 한다
      const stale = `${dir}.stale-${Date.now()}`;
      try {
        renameSync(dir, stale);
        log.warn(`세션 작업트리 삭제 불가(잠김) → ${basename(stale)}로 이동. 나중에 직접 지우세요.`);
      } catch (e) {
        log.warn(`세션 작업트리 정리 실패 ${dir}: ${(e as Error).message}`);
      }
    }
    if (hasBase) {
      await this.#c.run(base, 'worktree', 'prune').catch(() => undefined); // 다음 prepare 에서 다시 시도
    }
  }

  /** 세션 작업트리 제거(종료·다시 시작할 때). 실패해도 예외 없이 로그만 남긴다. */
  cleanup(projectPath: string, iid: number): Promise<void> {
    return this.#c.serial(this.#c.repoDir(projectPath), () => this.#cleanup(projectPath, iid));
  }

  async discard(dir: string): Promise<void> {
    this.#c.verifyWorktree(dir);
    await this.#c.run(dir, 'reset', '--hard', '--quiet');
    await this.#c.run(dir, 'clean', '-fdq');
  }

  /**
   * 원격 PR 브랜치와 맞춘다(§1-3 의 2): fetch → 안 올린 변경이 없으면 `merge --ff-only`.
   * 안 올린 변경(작업트리 변경·안 올린 커밋)이 있거나 갈라졌으면(누가 강제 푸시) `hard` 일 때만 `reset --hard` + `clean`, 아니면 failed.
   * `local` 은 버린(또는 버려야 할) 것의 목록이다.
   * `known`(사람이 본 head·봇이 올린 SHA)을 주면 받은 원격 머리가 그 안에 있을 때만 맞춘다 — 아니면 아무것도 건드리지 않고
   * `foreign`(N8: 사람의 피드백을 받은 뒤 들어온 낯선 커밋 위에 고치지 않는다). 받기와 확인이 같은 차례 안이라 그 사이에 머리가 바뀌지 않는다.
   */
  syncToRemote(dir: string, branch: string, hard: boolean, known: readonly string[] | null = null): Promise<SyncResult> {
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      await this.#c.runRemote(dir, 'fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
      const dirty = await this.#c.changed(dir);
      const ahead = (await this.#c.run(dir, 'rev-list', '--count', `origin/${branch}..HEAD`)).trim() !== '0';
      const local = ahead ? [...dirty, '(올리지 않은 커밋)'] : dirty;
      if (known !== null) {
        const remote = (await this.#c.run(dir, 'rev-parse', `refs/remotes/origin/${branch}`)).trim();
        if (!known.includes(remote)) {
          return { result: 'foreign', local, remote };
        }
      }
      if (local.length === 0) {
        try {
          await this.#c.run(dir, 'merge', '--ff-only', '--quiet', `origin/${branch}`);
          return { result: 'ff', local: [] };
        } catch {
          // 갈라졌다(누가 강제 푸시) — 아래로
        }
      }
      if (!hard) {
        return { result: 'failed', local };
      }
      await this.#c.run(dir, 'reset', '--hard', '--quiet', `origin/${branch}`);
      await this.#c.run(dir, 'clean', '-fdq');
      return { result: 'reset', local };
    });
  }

  /** PR 브랜치에서 세션 작업트리를 다시 만든다(작업트리가 지워진 PR 단계 세션). 로컬 브랜치를 원격에 맞춘다. 돌려주는 값: 세션 디렉터리. */
  prepareFromBranch(projectPath: string, httpUrl: string, branch: string, iid: number): Promise<string> {
    requireNoDotSegments(branch, '브랜치 이름');
    return this.#c.serial(this.#c.repoDir(projectPath), async () => {
      const base = await this.#ensureClone(projectPath, httpUrl, 'git clone');
      const dir = this.#c.sessionDir(projectPath, iid);
      await this.#cleanup(projectPath, iid);
      mkdirs(dirname(dir), 'worktree 디렉터리 생성 실패');
      await this.#c.run(base, 'worktree', 'add', '--force', '--quiet', '-B', branch, dir, `origin/${branch}`);
      return dir;
    });
  }

  /**
   * 원격의 기준 브랜치를 받아 `origin/<base>` 를 옮긴다(N6). CI 유무 판정(base 의 워크플로)·충돌 확인·로컬 검사의 합치기가
   * 이 ref 를 읽으므로, 그 앞에 부른다 — 받지 않으면 PR 을 올린 뒤 앞서간 base 를 놓친다. 실패하면 예외.
   */
  async fetchBase(dir: string, base: string): Promise<void> {
    requireNoDotSegments(base, '브랜치 이름');
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      await this.#c.runRemote(dir, 'fetch', '--quiet', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`);
    });
  }

  /**
   * 로컬 검사용 임시 작업트리(§2-3): PR head 에서 detached 로 만들고 `origin/<base>` 를 커밋 없이 합친다. PR 작업트리는 건드리지 않는다.
   * 자리는 `<세션 작업트리>__check`(같은 `__wt` 폴더 — 정한 것 (s)). `dispose` 가 지운다(실패·재시작으로 남은 것은 `cleanup` 이 함께 지운다).
   * `conflicted` 는 진짜 충돌(합치지 못한 경로가 남음)일 때만 참이다. 합치기가 다른 까닭(없는 `origin/<base>` 등)으로 실패하면
   * 임시 작업트리를 지우고 예외 — 충돌이 아닌 것을 「충돌」로 사람에게 넘기지 않는다.
   */
  checkTree(dir: string, base: string): Promise<CheckTree> {
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      const root = queueKey(dir);
      const path = checkDir(dir);
      const remove = async (): Promise<void> => {
        await this.#c.run(root, 'worktree', 'remove', '--force', path).catch(() => undefined);
        rmSync(path, { recursive: true, force: true });
        await this.#c.run(root, 'worktree', 'prune').catch(() => undefined);
      };
      await remove();
      const head = (await this.#c.run(dir, 'rev-parse', 'HEAD')).trim();
      await this.#c.run(root, 'worktree', 'add', '--force', '--detach', '--quiet', path, head);
      let conflicted = false;
      try {
        const args = [
          '-c',
          'user.name=dev-agent',
          '-c',
          'user.email=dev-agent@localhost',
          'merge',
          '--no-commit',
          '--no-ff',
          '--quiet',
          `origin/${base}`,
        ];
        const merged = await this.#c.spawn(path, false, args);
        if (merged.code !== 0) {
          // 충돌은 종료 코드 1 + 합치지 못한 경로가 남는 것뿐이다. 없는 ref·잠금·디스크 같은 다른 실패도 1 로 끝나므로 경로를 함께 본다
          const unmerged =
            merged.code === 1 ? (await this.#c.run(path, 'diff', ...DIFF_SAFE, '--name-only', '--diff-filter=U')).trim() : '';
          if (unmerged === '') {
            throw new Error(`git ${redact(args).join(' ')} 실패(exit=${merged.code}): ${merged.err.trim()}`);
          }
          conflicted = true;
        }
      } catch (e) {
        await remove().catch(() => undefined); // 이미 차례 안이다 — `dispose` 를 부르면 스스로를 기다린다
        throw e;
      }
      return { dir: path, conflicted, dispose: () => this.#c.serial(queueKey(dir), remove) };
    });
  }

  /**
   * 검사 관문의 작업트리(`<세션 작업트리>__gate`). 세션 작업트리는 건드리지 않는다 — 빌드 결과와 받은 의존성이 커밋에 섞이지 않게.
   * 지금 내용은 임시 인덱스로 커밋 하나에 담는다(`.gitignore` 를 따르고 세션의 인덱스는 그대로 둔다). `cleanup` 이 지운다.
   */
  gateTree(dir: string, base: string): Promise<GateTree> {
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      const root = queueKey(dir);
      const path = gateDir(dir);
      const before = (await this.#c.run(dir, 'merge-base', 'HEAD', `origin/${base}`)).trim();
      const after = await this.#snapshot(dir);
      const fresh = !existsSync(join(path, '.git'));
      if (fresh) {
        rmSync(path, { recursive: true, force: true });
        await this.#c.run(root, 'worktree', 'prune');
        await this.#c.run(root, 'worktree', 'add', '--force', '--detach', '--quiet', path, before);
      }
      const names = await this.#c.run(dir, 'diff', ...DIFF_SAFE, '--no-renames', '--name-only', '-z', before, after, '--');
      const put = async (commit: string): Promise<void> => {
        this.#c.verifyWorktree(path);
        await this.#c.run(path, 'checkout', '--quiet', '--force', '--detach', commit);
        // 앞 코드의 빌드 결과가 남아 통과하는 일이 없게 무시된 파일도 지운다. 받아 둔 의존성만 남긴다
        await this.#c.run(path, 'clean', '-ffdxq', ...KEPT.flatMap((name) => ['-e', name]));
      };
      const use = (which: 'before' | 'after'): Promise<void> =>
        this.#c.serial(queueKey(dir), () => put(which === 'before' ? before : after));
      const useTests = (files: readonly string[]): Promise<void> =>
        this.#c.serial(queueKey(dir), async () => {
          await put(before);
          // 한 줄이 너무 길어지지 않게 나눈다(Windows 는 32K). `--no-overlay`: 세션이 지운 파일은 지운다
          for (let i = 0; i < files.length; i += 50) {
            const some = files.slice(i, i + 50);
            await this.#c.run(path, '--literal-pathspecs', 'checkout', '--quiet', '--no-overlay', after, '--', ...some);
          }
        });
      return { dir: path, fresh, before, after, changed: names.split('\0').filter((f) => f !== ''), use, useTests };
    });
  }

  /** 작업트리의 지금 내용을 담은 커밋(인덱스와 HEAD 는 바꾸지 않는다). */
  async #snapshot(dir: string): Promise<string> {
    const tmp = mkdtempSync(join(tmpdir(), 'dev-agent-gate-'));
    try {
      const env = { GIT_INDEX_FILE: join(tmp, 'index') };
      const git = async (...args: string[]): Promise<string> => {
        const r = await this.#c.spawn(dir, false, args, null, env);
        if (r.code !== 0) {
          throw new Error(`git ${redact(args).join(' ')} 실패(exit=${r.code}): ${r.err.trim()}`);
        }
        return r.out.trim();
      };
      await git('read-tree', 'HEAD');
      await git('add', '-A');
      const tree = await git('write-tree');
      const who = ['-c', 'user.name=dev-agent', '-c', 'user.email=dev-agent@localhost', '-c', 'commit.gpgsign=false'];
      return await git(...who, 'commit-tree', tree, '-p', 'HEAD', '-m', 'dev-agent gate');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
}

/**
 * 검사 관문이 앞뒤 코드를 오갈 때 남기는 것: 받아 둔 의존성과 Cargo 의 빌드 결과(파일 시각을 보고 바뀐 것을 다시 짓는다).
 * `*.egg-info`, `_version.py` 는 Python 패키지를 설치할 때만 생긴다. 지우면 같은 의존성이라 다시 설치하지 않는 다음 검사가 실패한다.
 */
const KEPT: readonly string[] = ['node_modules', '.gradle', '.venv', '*.egg-info', '_version.py', 'vendor', '.gems', '.cargo-target'];

/** 세션 작업트리의 로컬 검사용 임시 작업트리 자리(`<세션 작업트리>__check` — 같은 `__wt` 폴더라 기준 clone 이 같다). */
export function checkDir(sessionDir: string): string {
  return `${sessionDir}__check`;
}

/** 검사 관문의 작업트리 자리(`GateTree`). */
export function gateDir(sessionDir: string): string {
  return `${sessionDir}__gate`;
}
