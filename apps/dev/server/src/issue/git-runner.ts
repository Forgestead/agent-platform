import type { MergeIntoResult } from './git-commits.ts';
import { GitExec, type GitRunnerOptions } from './git-exec.ts';
import type { GitCommand } from './git-hardening.ts';
import type { CheckTree, GateTree, SyncResult } from './git-worktrees.ts';
import type { RangeShape } from './range-shape.ts';

/**
 * 저장소 git 조작. 인증 토큰은 `.git/config` 에 남기지 않도록 명령별 환경변수(`GIT_CONFIG_*`)로
 * `http.<GitHub 주소>/.extraheader=Authorization: Basic base64(x-access-token:TOKEN)` 를 넣는다.
 * 키를 GitHub 호스트로 한정하므로 참고 저장소·서브모듈 등 다른 호스트로는 토큰이 나가지 않는다.
 * 인증 환경변수는 원격 명령(clone·fetch·push·ls-remote)에만 붙이고, 로컬 명령(status·add·commit 등)에는 붙이지 않는다.
 * 에이전트가 쓴 worktree 의 설정·훅이 토큰이 든 환경에서 실행되지 않도록 모든 호출에 훅·fsmonitor 를 끄고(`HARDENING`),
 * 세션 worktree 를 건드리는 호출 전에 `.git` 파일이 플랫폼이 만든 값인지 확인한다(`verifyWorktree`).
 *
 * 디렉터리 구조: 프로젝트당 기준 clone 하나(`repoDir`) + 이슈 세션당 `git worktree` 하나(`sessionDir`).
 * 세션마다 독립 작업트리를 쓰므로 앞 건이 수정 중이어도 다음 건을 같은 프로젝트에서 미리 분석할 수 있고,
 * Claude 세션(작업 디렉터리 기준으로 저장된다)도 세션 디렉터리에 고정된다.
 *
 * 푸시는 컨벤션 접두어(`{유형}/…`)로 시작하는 브랜치에만 한다 — 기본 브랜치 직접 푸시 차단.
 *
 * 기준 clone 을 건드리는 작업(clone·fetch·worktree 추가/제거, 참고 worktree 맞추기·되돌리기, 커밋·푸시)은 저장소마다 차례로 돈다
 * (`serial`). 이슈 세션 여럿과 질의가 같은 저장소를 함께 쓰므로, 겹치면 clone 이 같은 폴더에 두 번 돌고 fetch·worktree 가
 * 서로의 잠금 파일(`*.lock`)에 걸린다. 차례는 이 프로세스 안에서만 지킨다(같은 작업 디렉터리를 다른 인스턴스와 나눠 쓰지 않는다).
 */
export class GitRunner {
  readonly #c: GitExec;

  constructor(options: GitRunnerOptions) {
    this.#c = new GitExec(options);
  }

  /** 프로젝트 경로(`group/repo`) → 기준 clone 디렉터리. */
  repoDir(projectPath: string): string {
    return this.#c.repoDir(projectPath);
  }

  /** 이슈 세션 전용 작업트리 디렉터리: `<작업 디렉터리>/<project>__wt/issue-<번호>`. */
  sessionDir(projectPath: string, iid: number): string {
    return this.#c.sessionDir(projectPath, iid);
  }

  /** 참고 저장소(읽기 전용) worktree 위치: `<작업 디렉터리>/<project>__ref/<branch>`. 세션과 무관하게 함께 쓰고 지우지 않는다. */
  referenceDir(projectPath: string, branch: string): string {
    return this.#c.referenceDir(projectPath, branch);
  }

  /** 세션 작업트리 준비: 기준 clone(처음 한 번) → fetch → 기존 worktree 제거 → `origin/<기본 브랜치>` 에서 새 worktree. 돌려주는 값: 세션 디렉터리. */
  prepare(projectPath: string, httpUrl: string, defaultBranch: string, iid: number): Promise<string> {
    return this.#c.trees.prepare(projectPath, httpUrl, defaultBranch, iid);
  }

  /** 참고 저장소 준비: 기준 clone(처음 한 번) → fetch → `origin/<branch>` 를 가리키는 detached worktree 를 만들거나 그 커밋으로 맞춘다. */
  prepareReference(projectPath: string, httpUrl: string, branch: string): Promise<string> {
    return this.#c.trees.prepareReference(projectPath, httpUrl, branch);
  }

  /** 참고 worktree 의 변경(수정·추가 파일). */
  referenceChanges(dir: string): Promise<string> {
    return this.#c.trees.referenceChanges(dir);
  }

  /** 참고 worktree 를 원래 커밋으로 되돌린다(변경 버림 + 추가 파일 삭제). */
  resetReference(dir: string): Promise<void> {
    return this.#c.trees.resetReference(dir);
  }

  /** 세션 작업트리 제거(종료·다시 시작할 때). */
  cleanup(projectPath: string, iid: number): Promise<void> {
    return this.#c.trees.cleanup(projectPath, iid);
  }

  /** 원격에 그 브랜치가 이미 있는지(같은 이슈를 다시 돌릴 때 기존 PR 브랜치를 덮지 않으려고). */
  remoteBranchExists(dir: string, branch: string): Promise<boolean> {
    return this.#c.commits.remoteBranchExists(dir, branch);
  }

  diffStat(dir: string): Promise<string> {
    return this.#c.reads.diffStat(dir);
  }

  diff(dir: string, maxChars: number): Promise<string> {
    return this.#c.reads.diff(dir, maxChars);
  }

  /** 커밋 하나의 diff(통계 포함). */
  show(dir: string, sha: string, maxChars: number): Promise<string> {
    return this.#c.reads.show(dir, sha, maxChars);
  }

  hasChanges(dir: string): Promise<boolean> {
    return this.#c.reads.hasChanges(dir);
  }

  /** 작업트리에서 바뀐 파일(수정·추가·삭제, 저장소 기준 상대 경로 `/` 구분). */
  changedFiles(dir: string): Promise<string[]> {
    return this.#c.reads.changedFiles(dir);
  }

  discard(dir: string): Promise<void> {
    return this.#c.trees.discard(dir);
  }

  /** 지금 작업트리의 변경을 새 브랜치로 커밋·푸시한다. */
  commitAndPush(dir: string, branch: string, message: string): Promise<string> {
    return this.#c.commits.commitAndPush(dir, branch, message);
  }

  /** PR 브랜치에 커밋을 더해 푸시한다(커밋 → 푸시를 한 번에 — 시험·도구용). */
  commitAndPushFollowUp(dir: string, branch: string, message: string): Promise<string> {
    return this.#c.commits.commitAndPushFollowUp(dir, branch, message);
  }

  /** PR 브랜치에 더할 커밋을 만든다(푸시하지 않는다 — C7: 서비스가 이 SHA 를 `pushed_shas` 에 적은 뒤 `pushFollowUp` 을 부른다. */
  commitFollowUp(dir: string, message: string): Promise<string> {
    return this.#c.commits.commitFollowUp(dir, message);
  }

  /** `commitFollowUp` 이 만든 커밋(작업트리 HEAD)을 PR 브랜치로 푸시한다. */
  pushFollowUp(dir: string, branch: string, undo: 'mixed' | 'hard' = 'mixed'): Promise<void> {
    return this.#c.commits.pushFollowUp(dir, branch, undo);
  }

  /** 자세한 것은 `GitWorktrees.syncToRemote` 에 있다. */
  syncToRemote(dir: string, branch: string, hard: boolean, known: readonly string[] | null = null): Promise<SyncResult> {
    return this.#c.trees.syncToRemote(dir, branch, hard, known);
  }

  /** PR 브랜치에서 세션 작업트리를 다시 만든다(작업트리가 지워진 PR 단계 세션). */
  prepareFromBranch(projectPath: string, httpUrl: string, branch: string, iid: number): Promise<string> {
    return this.#c.trees.prepareFromBranch(projectPath, httpUrl, branch, iid);
  }

  /** 원격의 기준 브랜치를 받아 `origin/<base>` 를 옮긴다(N6). */
  fetchBase(dir: string, base: string): Promise<void> {
    return this.#c.trees.fetchBase(dir, base);
  }

  /** 작업트리 HEAD 의 전체 SHA. */
  headSha(dir: string): Promise<string> {
    return this.#c.reads.headSha(dir);
  }

  /** PR 이 바꾼 파일(`origin/<base>...HEAD`, 저장소 기준 상대 경로) — 워크플로 paths 거르기용. */
  changedSince(dir: string, base: string): Promise<string[]> {
    return this.#c.reads.changedSince(dir, base);
  }

  /** 작업트리 HEAD 와 `ref`(보통 `origin/<기준 브랜치>`)의 merge-base 전체 SHA. 공통 조상이 없으면 예외. */
  mergeBase(dir: string, ref: string): Promise<string> {
    return this.#c.reads.mergeBase(dir, ref);
  }

  /** `<base>...HEAD` 에서 바뀐 파일(저장소 기준 상대 경로) — 이름 바꾸기를 찾지 않는다(`--no-renames`): 옮긴 파일은 옛 이름(지움)과 새 이름(더함)이 함께 나온다. */
  changedSinceNoRenames(dir: string, baseSha: string): Promise<string[]> {
    return this.#c.reads.changedSinceNoRenames(dir, baseSha);
  }

  /** `<base>...HEAD` 의 크기: 더한 줄 + 지운 줄(`--shortstat`). */
  rangeStat(dir: string, baseSha: string): Promise<number> {
    return this.#c.reads.rangeStat(dir, baseSha);
  }

  /** `<base>...HEAD` diff 의 patch-id(`git patch-id --stable` — 줄 번호·공백 위치와 무관한 변경 내용의 지문). */
  patchId(dir: string, baseSha: string): Promise<string | null> {
    return this.#c.reads.patchId(dir, baseSha);
  }

  /** PR 작업트리에 `origin/<base>` 를 합친다(커밋 `message`). */
  mergeBaseInto(dir: string, base: string, message: string, keepConflicts: boolean): Promise<MergeIntoResult> {
    return this.#c.commits.mergeBaseInto(dir, base, message, keepConflicts);
  }

  /** 합치기 중인가(`MERGE_HEAD` 가 있다 — 충돌을 풀고 아직 커밋하지 않았다). */
  mergeInProgress(dir: string): Promise<boolean> {
    return this.#c.commits.mergeInProgress(dir);
  }

  /** 합치기를 물린다(작업트리를 합치기 전 HEAD 로). */
  abortMerge(dir: string): Promise<void> {
    return this.#c.commits.abortMerge(dir);
  }

  /** 충돌 표시(`<<<<<<< `·`>>>>>>> ` 로 시작하는 줄)가 남은 파일(저장소 기준 상대 경로). */
  conflictMarkers(dir: string, paths: readonly string[]): Promise<string[]> {
    return this.#c.commits.conflictMarkers(dir, paths);
  }

  /** `sha` 가 `ref` 의 조상인가(같으면 참). */
  isAncestor(dir: string, sha: string, ref: string): Promise<boolean> {
    return this.#c.reads.isAncestor(dir, sha, ref);
  }

  /** 자세한 것은 `GitReads.rangeShape` 에 있다. */
  rangeShape(dir: string, baseSha: string): Promise<RangeShape> {
    return this.#c.reads.rangeShape(dir, baseSha);
  }

  /** 범위 diff(화면 Diff 탭·병합 대기의 diff, `origin/<base>...<head>`, 통계 포함). */
  rangeDiff(dir: string, base: string, head: string, maxChars: number): Promise<string> {
    return this.#c.reads.rangeDiff(dir, base, head, maxChars);
  }

  /** ref 의 폴더에 든 YAML(`.yml`·`.yaml`, 바로 아래만) — 워크플로 판정용. 200KB 넘는 파일은 건너뛴다. */
  filesAt(dir: string, ref: string, folder: string): Promise<{ path: string; text: string }[]> {
    return this.#c.reads.filesAt(dir, ref, folder);
  }

  /** `paths` 중 ref 에 있는 것(파일·폴더, `paths` 순서). */
  pathsAt(dir: string, ref: string, paths: readonly string[]): Promise<string[]> {
    return this.#c.reads.pathsAt(dir, ref, paths);
  }

  /** PR head 와 `origin/<base>` 를 합치면 충돌하는지(작업트리를 건드리지 않는다). */
  mergeTreeConflicts(dir: string, base: string): Promise<boolean | null> {
    return this.#c.reads.mergeTreeConflicts(dir, base);
  }

  /** 로컬 검사용 임시 작업트리(§2-3): PR head 에서 detached 로 만들고 `origin/<base>` 를 커밋 없이 합친다. */
  checkTree(dir: string, base: string): Promise<CheckTree> {
    return this.#c.trees.checkTree(dir, base);
  }

  /** 검사 관문의 작업트리: 수정 전 코드와 세션이 고친 코드를 번갈아 놓는다. */
  gateTree(dir: string, base: string): Promise<GateTree> {
    return this.#c.trees.gateTree(dir, base);
  }

  /** 자세한 것은 `GitExec.branchName` 에 있다. */
  branchName(workType: string | null | undefined, issueNumber: number): string {
    return this.#c.branchName(workType, issueNumber);
  }

  /** 푸시해도 되는 브랜치인지: 허용 접두어로 시작하고 main·master·develop 같은 기준 브랜치가 아니어야 한다. */
  isPushable(branch: string | null | undefined): boolean {
    return this.#c.isPushable(branch);
  }

  /** 플랫폼이 만든 세션·참고 worktree 의 `.git` 파일이 기준 clone 의 `worktrees/<이름>` 을 가리키는지 확인한다. */
  verifyWorktree(dir: string): void {
    this.#c.verifyWorktree(dir);
  }

  /** 실행할 명령과 환경. `remote` 일 때만 인증 환경변수가 든다. */
  command(remote: boolean, args: readonly string[]): GitCommand {
    return this.#c.command(remote, args);
  }
}
