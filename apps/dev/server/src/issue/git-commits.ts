import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

import type { GitExec } from './git-exec.ts';
import { DIFF_SAFE } from './git-hardening.ts';
import { orDefault, queueKey, redact, requireNoDotSegments, requireSha } from './git-shared.ts';

/** `mergeBaseInto` 의 결과(3.9.0): 이미 들어 있음, 합친 병합 커밋, 충돌한 경로. */
export type MergeIntoResult =
  | { readonly kind: 'upToDate' }
  | { readonly kind: 'merged'; readonly sha: string }
  | { readonly kind: 'conflict'; readonly paths: readonly string[] };

/**
 * 커밋, 푸시, 기준 브랜치 합치기.
 *
 * 기준 브랜치 합치기(3.9.0 — BEHIND 따라잡기·충돌 해결)는 PR 작업트리에서 `merge --no-ff origin/<base>` 를 한다.
 * GitHub 의 update-branch API·rebase·강제 푸시는 쓰지 않는다. 받기(`fetchBase`)는 부르는 쪽이 먼저 한다.
 */
export class GitCommits {
  readonly #c: GitExec;

  constructor(c: GitExec) {
    this.#c = c;
  }

  /**
   * 원격에 그 브랜치가 이미 있는지(같은 이슈를 다시 돌릴 때 기존 PR 브랜치를 덮지 않으려고).
   * `ls-remote` 의 패턴은 ref 의 뒤쪽과 맞춘다(`fix/1` 이 `wip/fix/1` 에도 맞는다) — 전체 ref 로 묻고, 받은 줄의 ref 가 같은지도 본다.
   */
  async remoteBranchExists(dir: string, branch: string): Promise<boolean> {
    this.#c.verifyWorktree(dir);
    const ref = `refs/heads/${branch}`;
    const lines = (await this.#c.runRemote(dir, 'ls-remote', '--heads', 'origin', ref)).split('\n');
    return lines.some((l) => l.slice(l.indexOf('\t') + 1).trim() === ref);
  }

  async #commitAndPush(dir: string, branch: string, message: string): Promise<string> {
    this.#c.verifyWorktree(dir);
    await this.#c.run(dir, 'checkout', '--quiet', '-B', branch);
    await this.#c.run(dir, 'add', '-A');
    await this.#c.run(
      dir,
      '-c',
      `user.name=${orDefault(this.#c.issue.gitUserName, 'dev-agent')}`,
      '-c',
      `user.email=${orDefault(this.#c.issue.gitUserEmail, 'dev-agent@localhost')}`,
      'commit',
      '--quiet',
      '-m',
      message,
    );
    try {
      // 강제 푸시 없음: 다시 돌릴 때는 부르는 쪽이 새 브랜치 이름을 쓴다
      await this.#c.runRemote(dir, 'push', '--quiet', '-u', 'origin', branch);
    } catch (e) {
      // 푸시가 실패하면 방금 만든 커밋을 풀어 변경을 작업트리에 돌려놓는다. 그대로 두면 작업트리가 깨끗해 보여
      // (`hasChanges` 가 false) 다시 시도할 수 없고, 화면의 변경 내용도 비어 보인다.
      await this.#c.run(dir, 'reset', '--quiet', '--mixed', 'HEAD~1').catch((undo: unknown) => {
        log.warn(`푸시 실패 뒤 커밋 되돌리기 실패 ${dir}: ${(undo as Error).message}`);
      });
      throw e;
    }
    return (await this.#c.run(dir, 'rev-parse', 'HEAD')).trim();
  }

  /** 지금 작업트리의 변경을 새 브랜치로 커밋·푸시한다. 돌려주는 값: 커밋 SHA(전체 40자 — 병합 API 의 sha 로 보낸다). */
  async commitAndPush(dir: string, branch: string, message: string): Promise<string> {
    if (!this.#c.isPushable(branch)) {
      throw new Error(`허용되지 않은 브랜치 이름(컨벤션 접두어 [${this.#c.issue.prefixes.join(', ')}]/… 만, 기준 브랜치 금지): ${branch}`);
    }
    // 브랜치 만들기·푸시가 기준 clone 의 refs 를 고친다(같은 저장소의 fetch 와 겹치면 ref 잠금에 걸린다)
    return this.#c.serial(queueKey(dir), () => this.#commitAndPush(dir, branch, message));
  }

  /**
   * PR 브랜치에 커밋을 더해 푸시한다(커밋 → 푸시를 한 번에 — 시험·도구용). 강제 푸시 없음. 실패하면 커밋을 풀어 변경을 작업트리에 돌려놓는다.
   * 돌려주는 값: 전체 SHA. 서비스는 둘 사이에 봇이 올린 SHA 를 기록해야 하므로 `commitFollowUp` → `pushFollowUp` 을 따로 부른다(C7).
   */
  async commitAndPushFollowUp(dir: string, branch: string, message: string): Promise<string> {
    this.#c.requirePushable(branch); // 커밋하기 전에(올릴 수 없는 브랜치면 커밋도 만들지 않는다)
    const sha = await this.commitFollowUp(dir, message);
    await this.pushFollowUp(dir, branch);
    return sha;
  }

  /**
   * PR 브랜치에 더할 커밋을 만든다(푸시하지 않는다 — C7: 서비스가 이 SHA 를 `pushed_shas` 에 적은 뒤 `pushFollowUp` 을 부른다.
   * 푸시와 기록 사이에 플랫폼이 죽어도 다음 확인이 봇의 커밋을 남의 커밋으로 읽지 않게). 돌려주는 값: 전체 SHA.
   */
  async commitFollowUp(dir: string, message: string): Promise<string> {
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      await this.#c.run(dir, 'add', '-A');
      await this.#c.run(
        dir,
        '-c',
        `user.name=${orDefault(this.#c.issue.gitUserName, 'dev-agent')}`,
        '-c',
        `user.email=${orDefault(this.#c.issue.gitUserEmail, 'dev-agent@localhost')}`,
        'commit',
        '--quiet',
        '-m',
        message,
      );
      const sha = (await this.#c.run(dir, 'rev-parse', 'HEAD')).trim();
      requireSha(sha);
      return sha;
    });
  }

  /**
   * `commitFollowUp` 이 만든 커밋(작업트리 HEAD)을 PR 브랜치로 푸시한다. 강제 푸시 없음. 실패하면 그 커밋을 풀어 변경을 작업트리에
   * 돌려놓고 던진다(`#commitAndPush` 와 같은 까닭: 커밋이 남으면 작업트리가 깨끗해 보여 다시 시도할 수 없다).
   * `undo` 가 `hard` 면 커밋째 버린다 — 기준 브랜치를 합친 병합 커밋(3.9.0)은 풀면 기준 브랜치의 변경이 안 올린 변경으로 남는다.
   */
  async pushFollowUp(dir: string, branch: string, undo: 'mixed' | 'hard' = 'mixed'): Promise<void> {
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      try {
        this.#c.requirePushable(branch); // 올릴 수 없는 브랜치도 푸시 실패와 같게 커밋을 푼다
        await this.#c.runRemote(dir, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`);
      } catch (e) {
        await this.#c.run(dir, 'reset', '--quiet', `--${undo}`, 'HEAD~1').catch((undo: unknown) => {
          log.warn(`푸시 실패 뒤 커밋 되돌리기 실패 ${dir}: ${(undo as Error).message}`);
        });
        throw e;
      }
    });
  }

  /**
   * PR 작업트리에 `origin/<base>` 를 합친다(커밋 `message`). 이미 들어 있으면 `upToDate`(아무것도 바꾸지 않는다).
   * 충돌이면 `conflict` 와 합치지 못한 경로 — `keepConflicts` 가 거짓이면 합치기를 물러(`merge --abort`) 작업트리를 그대로 두고,
   * 참이면 충돌 표시가 남은 합치기 상태로 둔다(수정 세션이 풀고 `commitFollowUp` 이 병합 커밋을 만든다).
   * 충돌이 아닌 실패(없는 ref·잠금)는 합치기를 물리고 예외.
   */
  async mergeBaseInto(dir: string, base: string, message: string, keepConflicts: boolean): Promise<MergeIntoResult> {
    requireNoDotSegments(base, '브랜치 이름');
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      const ref = `refs/remotes/origin/${base}`;
      const inside = await this.#c.execCode(dir, ['merge-base', '--is-ancestor', ref, 'HEAD']);
      if (inside.code === 0) {
        return { kind: 'upToDate' };
      }
      const args = [
        '-c',
        `user.name=${orDefault(this.#c.issue.gitUserName, 'dev-agent')}`,
        '-c',
        `user.email=${orDefault(this.#c.issue.gitUserEmail, 'dev-agent@localhost')}`,
        'merge',
        '--no-ff',
        '--no-edit',
        '--quiet',
        '-m',
        message,
        ref,
      ];
      const merged = await this.#c.spawn(dir, false, args);
      if (merged.code === 0) {
        const sha = (await this.#c.run(dir, 'rev-parse', 'HEAD')).trim();
        requireSha(sha);
        return { kind: 'merged', sha };
      }
      const unmerged =
        merged.code === 1
          ? (await this.#c.run(dir, 'diff', ...DIFF_SAFE, '--name-only', '-z', '--diff-filter=U')).split('\0').filter((p) => p !== '')
          : [];
      if (unmerged.length === 0 || !keepConflicts) {
        await this.#c.run(dir, 'merge', '--abort').catch(() => undefined);
      }
      if (unmerged.length === 0) {
        throw new Error(`git ${redact(args).join(' ')} 실패(exit=${merged.code}): ${merged.err.trim()}`);
      }
      return { kind: 'conflict', paths: unmerged };
    });
  }

  /** 합치기 중인가(`MERGE_HEAD` 가 있다 — 충돌을 풀고 아직 커밋하지 않았다). */
  async mergeInProgress(dir: string): Promise<boolean> {
    this.#c.verifyWorktree(dir);
    return (await this.#c.execCode(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).code === 0;
  }

  /** 합치기를 물린다(작업트리를 합치기 전 HEAD 로). 합치기 중이 아니면 아무 일도 없다. */
  abortMerge(dir: string): Promise<void> {
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      if ((await this.#c.execCode(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).code === 0) {
        await this.#c.run(dir, 'merge', '--abort');
      }
    });
  }

  /**
   * 충돌 표시(`<<<<<<< `·`>>>>>>> ` 로 시작하는 줄)가 남은 파일(저장소 기준 상대 경로). `=======` 는 보지 않는다(마크다운 제목 밑줄과 겹친다).
   * 없는 파일(충돌 해결로 지움)은 건너뛴다. 작업트리 밖으로 나가는 경로는 받지 않는다.
   */
  async conflictMarkers(dir: string, paths: readonly string[]): Promise<string[]> {
    this.#c.verifyWorktree(dir);
    const found: string[] = [];
    for (const p of paths) {
      if (isAbsolute(p) || p.split(/[/\\]/).includes('..')) {
        continue;
      }
      const full = join(dir, p);
      if (!existsSync(full) || !statSync(full).isFile()) {
        continue;
      }
      if (/^(<{7}|>{7})( |$)/m.test(readFileSync(full, 'latin1'))) {
        found.push(p);
      }
    }
    return found;
  }
}
