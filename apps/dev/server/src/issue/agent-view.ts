import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { RunInfo } from '../agent/coding-agent.ts';
import type { AgentContext } from './agent-context.ts';
import { isDirectory } from './agent-context.ts';
import type { SessionDiff } from './agent-deps.ts';
import { messageOf } from './pr-shared.ts';
import { FIXING, holdsSlot, isPrStage, type IssueSession, isWaiting, PUSHING, REVIEW_WAIT, waitsOnPr } from './session.ts';
import { shortSha } from './texts.ts';

const NO_DIFF: SessionDiff = { diff: null, head: null, missing: false };

/** 화면 조회: 활성 세션, 실행 정보, 변경 내용(diff). */
export class AgentView {
  readonly #c: AgentContext;

  constructor(c: AgentContext) {
    this.#c = c;
  }

  /** 지금 에이전트가 돌고 있는 세션의 실행 정보(모델·노력·단계·시작 시각). 선분석 세션 포함. */
  runningInfo(): Map<number, RunInfo> {
    const { sessions, agent } = this.#c.d;
    const out = new Map<number, RunInfo>();
    if (!this.#c.config.enabled) {
      return out;
    }
    const all = sessions.findActiveAll();
    const pre = sessions.findPreparing();
    if (pre !== null) {
      all.push(pre);
    }
    for (const s of all) {
      const info =
        agent.runInfo(s.claudeSessionId) ??
        agent.runInfo(this.#c.reviewerSessions.get(s.id) ?? null) ??
        agent.runInfo(this.#c.pr.reviewSessions.get(s.id) ?? null);
      if (info !== null) {
        out.set(s.id, info);
      }
    }
    return out;
  }

  /** 활성 세션 전부(오래된 순). */
  activeSessions(): IssueSession[] {
    return this.#c.config.enabled ? this.#c.d.sessions.findActiveAll() : [];
  }

  /** 대표 활성 세션: 확인 대기 중인 것이 있으면 그중 첫 건, 없으면 첫 활성 건. */
  activeSession(): IssueSession | null {
    const active = this.activeSessions();
    return active.find(isWaiting) ?? active[0] ?? null;
  }

  nextSession(): IssueSession | null {
    if (!this.#c.config.enabled) {
      return null;
    }
    const { sessions } = this.#c.d;
    return sessions.findReady() ?? sessions.findPreparing() ?? sessions.findNextNew();
  }

  /**
   * 세션의 변경 내용과 그것이 어느 커밋의 것인지. 수정 중·리뷰 대기면 작업트리 diff, PR 의 head 가 있으면 범위 diff
   * (`origin/<base>...<head>` — 뒤따른 커밋까지, `head` 에 그 SHA), 푸시 뒤(자동화 꺼짐)면 커밋 diff. 그 밖에는 `diff` null.
   * PR 단계(CI 확인·PR 수정·병합 대기·병합 중)에서는 지금 head 의 범위 diff 만 보여 준다: 그 커밋이 이 PC 에 없으면(다른 사람이 올린 커밋 —
   * PR 확인은 GitHub API 만 읽는다) PR 브랜치를 받아 다시 해 보고, 그래도 없으면 `missing` — 봇의 첫 커밋 diff 로 대신하지 않는다
   * (사람이 「봤다」고 믿고 보지 않은 커밋을 병합하게 된다). 끝난 세션은 범위 diff 가 안 되면 첫 커밋으로 물러선다.
   */
  async diffFor(id: number, maxChars: number): Promise<SessionDiff> {
    const { sessions, git } = this.#c.d;
    const s = sessions.find(id);
    if (s === null) {
      return NO_DIFF;
    }
    try {
      const base = git.repoDir(s.projectPath);
      const cloned = isDirectory(join(base, '.git'));
      if (s.headSha !== null && s.baseBranch !== null) {
        const live = isPrStage(s);
        const ranged = cloned ? await this.#rangeDiff(base, s.baseBranch, s.headSha, live ? s.branchName : null, maxChars) : null;
        if (ranged !== null) {
          return { diff: ranged, head: s.headSha, missing: false };
        }
        if (live) {
          return { diff: null, head: s.headSha, missing: true };
        }
      }
      if (s.commitSha !== null && s.commitSha.trim() !== '') {
        // 커밋은 기준 clone 과 함께 쓰므로 worktree 를 치운 뒤에도 볼 수 있다
        return cloned ? { diff: await git.show(base, s.commitSha, maxChars), head: null, missing: false } : NO_DIFF;
      }
      const dir = this.#c.dirOf(s);
      if (!existsSync(join(dir, '.git'))) {
        return NO_DIFF;
      }
      if (s.state === FIXING || s.state === REVIEW_WAIT || s.state === PUSHING) {
        return { diff: await git.diff(dir, maxChars), head: null, missing: false };
      }
    } catch (e) {
      return { diff: `(diff 조회 실패) ${messageOf(e)}`, head: null, missing: false };
    }
    return NO_DIFF;
  }

  /** 병합 대기의 「diff」 답: 지금 head 의 범위 diff. 그 커밋을 받지 못했으면 다른 diff 로 대신하지 않고 그렇다고 적는다. */
  async mergeWaitDiff(s: IssueSession): Promise<string> {
    const d = await this.diffFor(s.id, 6000);
    return d.missing
      ? `(지금 head ${shortSha(d.head)} 의 변경을 이 PC 에 받지 못했습니다 — GitHub 에서 확인해 주세요: ${s.prUrl ?? ''})`
      : (d.diff ?? '');
  }

  /**
   * 기준 clone 에서 범위 diff. 실패하면(head 커밋이 clone 에 없다) `branch` 를 원격에서 받아 한 번 더 해 본다 — 받기는 저장소별 차례
   * (`GitRunner.fetchBase` 가 기준 clone 을 열쇠로 줄을 선다, 기준 clone 은 worktree 확인 대상이 아니다). 그래도 안 되면 null.
   */
  async #rangeDiff(base: string, baseBranch: string, head: string, branch: string | null, maxChars: number): Promise<string | null> {
    const { git } = this.#c.d;
    try {
      return await git.rangeDiff(base, baseBranch, head, maxChars);
    } catch {
      if (branch === null) {
        return null;
      }
    }
    try {
      await git.fetchBase(base, branch);
      return await git.rangeDiff(base, baseBranch, head, maxChars);
    } catch {
      return null;
    }
  }

  /** 칸을 차지하는 세션 id(화면 「작업 중 N/동시」 — CI_WAIT·MERGE_WAIT 제외). */
  slotIds(): number[] {
    return this.activeSessions()
      .filter(holdsSlot)
      .map((s) => s.id);
  }

  /**
   * 칸을 쥐지 않고 기다리는 PR 단계 세션 id(CI_WAIT·MERGE_WAIT — 화면 「PR 진행 M」). 칸을 쥔 PR 단계(PR_REVIEWING·PR_FIXING·MERGING)는
   * `slotIds` 에 있다 — 둘에 함께 넣으면 홈의 「진행 중 N · PR 진행 M」이 같은 세션을 두 번 센다.
   */
  prIds(): number[] {
    return this.activeSessions()
      .filter(waitsOnPr)
      .map((s) => s.id);
  }
}
