import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { CiDetail, CiPresence } from '../api/agent.ts';
import { LOG_TAIL_LINES, MAX_FAILURE_LOGS, OTHER_CI_FILES, type RollupCheck, workflowsApplying } from './ci.ts';
import { ERROR, GIT } from './event-bus.ts';
import { gateWaitReason, parseMergeGate } from './merge-gate.ts';
import type { PrContext } from './pr-context.ts';
import { BaseFetchFailed, messageOf, prBaseOf, SessionLeftPrStage } from './pr-shared.ts';
import { findingsOf } from './review-store.ts';
import { CI_WAIT, type IssueSession, MERGE_WAIT, PR_FIXING, PR_POLL_STATES, PR_REVIEWING } from './session.ts';
import {
  abbreviate,
  REASON_AUTO_TRIED_PASSED,
  REASON_AUTOMATION_OFF,
  REASON_LOCAL_AUTO_TRIED_PASSED,
  REASON_LOCAL_REVIEW_OFF,
  REASON_LOCAL_REVIEW_PASSED,
  REASON_LOCAL_TRIED_PASSED,
  REASON_REVIEW_OFF,
  REASON_REVIEW_PASSED,
  REASON_TRIED_PASSED,
  reasonGateHeld,
  reasonObserveHold,
  reasonReviewed,
  reasonReviewedBroken,
} from './texts.ts';

const WORKFLOW_DIR = '.github/workflows';

/** PR 단계가 함께 보는 규칙(병합을 시도한 커밋·리뷰하지 않을 까닭)과 PR 작업트리·기준 브랜치 받기·CI 유무·실패 로그. */
export class PrPolicy {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /**
   * 사람이 이 head 의 병합을 시도했는가(`merge_attempt_sha` — 응답을 받지 못해 CI 확인으로 돌아온 세션. 확실한 거부·head 바뀜은 기록을 지운다).
   * 그런 커밋은 봇이 리뷰하지도 고치지도 않는다: 사람이 병합하려던 PR 에 봇 커밋을 더하게 되고, GitHub 이 늦게 병합을 끝냈다면 병합된
   * 브랜치에 커밋을 올리게 된다. 새 커밋이 올라오면(사람의 피드백·남의 커밋) head 가 달라져 풀린다.
   */
  mergeTried(s: IssueSession): boolean {
    return s.mergeAttemptSha !== null && s.headSha !== null && s.mergeAttemptSha === s.headSha;
  }

  /**
   * 통과한 PR 을 리뷰하지 않고 사람에게 넘길 까닭. null 이면 리뷰한다. 확인(`#onPass`)·칸 받기(`claimPrReview`)·리뷰 직전(`#prReviewSteps`)이
   * 같은 규칙을 본다 — 그 사이 설정이 바뀌었을 수 있다.
   * - PR 뒤 자동화를 껐다 → 「PR 뒤 자동화 꺼짐」. 리뷰 수준이 off → 「리뷰 꺼짐」.
   * - **이 세션이 이 head 를 이미 리뷰했다**(`pr_review` 에 행이 있다) → 다시 리뷰하지 않고 그 판정대로 사람에게. 같은 head 로 CI_WAIT 에
   *   돌아오는 길(사람의 「병합」 응답을 못 받음·판정을 적은 뒤 재기동)에서 리뷰가 다시 돌면, 사람이 병합하려던 PR 에 자동 수정이 커밋을 더한다.
   *   판정을 적은 리뷰(판정 없음 포함)만 행이 있다 — 다시 돌려 볼지는 사람이 정한다.
   * - **사람이 이 head 의 병합을 시도했다**(`mergeTried`) → 행이 없어도 리뷰하지 않는다. 행을 남기지 않고 병합 대기로 간 세션(리뷰 세션의
   *   시간 초과·오류, 가드·크기·빈 범위·작업트리, 리뷰 전에 넘어간 CI 시간 초과·체크 없음 …)에서 사람이 「병합」을 눌렀는데 응답을 못 받으면
   *   같은 head 로 CI_WAIT 에 돌아온다 — 거기서 리뷰가 돌아 지적하면 사람이 병합하려던 PR 에 봇 커밋이 붙는다.
   */
  passWithoutReview(s: IssueSession, ciState: string | null): string | null {
    const local = ciState === 'local_success';
    if (!this.#c.host.prAutomationOn()) {
      return REASON_AUTOMATION_OFF;
    }
    if (this.#c.d.automation.reviewLevel() === 'off') {
      return local ? REASON_LOCAL_REVIEW_OFF : REASON_REVIEW_OFF;
    }
    const reviewed = this.reviewedReason(s, local);
    if (reviewed !== null) {
      return reviewed;
    }
    if (!this.mergeTried(s)) {
      return null;
    }
    return s.mergeAttemptKind === 'auto'
      ? local
        ? REASON_LOCAL_AUTO_TRIED_PASSED
        : REASON_AUTO_TRIED_PASSED
      : local
        ? REASON_LOCAL_TRIED_PASSED
        : REASON_TRIED_PASSED;
  }

  /** 이 세션이 지금 head 를 이미 리뷰했으면(`pr_review` 행) 그 판정대로의 까닭, 리뷰한 적이 없으면 null. `local`: 검사 명령으로 통과한 PR. */
  reviewedReason(s: IssueSession, local: boolean): string | null {
    const done = s.headSha === null ? null : this.#c.d.reviews.latestForHead(s.id, s.headSha);
    if (done === null) {
      return null;
    }
    if (done.verdict === 'pass') {
      // 자동 병합이 이 head 의 병합을 시도했으면(결과를 모른 채 돌아왔다) 다시 하지 않는다
      if (this.mergeTried(s) && s.mergeAttemptKind === 'auto') {
        return local ? REASON_LOCAL_AUTO_TRIED_PASSED : REASON_AUTO_TRIED_PASSED;
      }
      // 이 head 를 관문이 평가했으면 그 결과로 까닭을 다시 만든다(계획 9-7) — 다시 평가하지 않는다(사람이 불려 와 있다)
      const gate = parseMergeGate(s.mergeGate);
      if (gate !== null && gate.headSha === s.headSha) {
        return gateWaitReason(gate, local);
      }
      const mode = this.#c.d.automation.autoMerge();
      if (mode === 'off') {
        return local ? REASON_LOCAL_REVIEW_PASSED : REASON_REVIEW_PASSED;
      }
      // 관문 평가가 없는 통과(관문 전에 끊겼다 등) — 병합하지 않는 쪽으로 적는다
      return mode === 'on' ? reasonGateHeld(['관문 평가 없음'], local) : reasonObserveHold(['관문 평가 없음'], local);
    }
    if (done.verdict === 'fail') {
      return reasonReviewed(findingsOf(done).filter((f) => f.inRange && f.severity === 'important').length);
    }
    return reasonReviewedBroken(done.why);
  }

  /** 원격의 기준 브랜치를 받는다(N6 — 앞서간 base 로 판정하게). 실패하면 `BaseFetchFailed`: 이번 판정을 건너뛴다. */
  async fetchBase(dir: string, base: string): Promise<void> {
    try {
      await this.#c.d.git.fetchBase(dir, base);
    } catch (e) {
      throw new BaseFetchFailed(`기준 브랜치 ${base} 받기 실패: ${messageOf(e)}`);
    }
  }

  /**
   * PR 단계의 작업트리. 없으면 PR 브랜치에서 다시 만든다(기준 clone 으로 물러서지 않는다). 못 만들면 예외.
   * 세션을 다시 읽어 PR 확인 상태(CI_WAIT·PR_REVIEWING·PR_FIXING·MERGE_WAIT)가 아니면 만들지 않고, 만드는 사이 끝났으면 치운다(N11) — 둘 다 `SessionLeftPrStage`.
   */
  async prWorktree(s: IssueSession): Promise<string> {
    const { git, sessions, projects, events } = this.#c.d;
    const live = sessions.find(s.id);
    if (live === null || !PR_POLL_STATES.includes(live.state)) {
      throw new SessionLeftPrStage();
    }
    const dir = git.sessionDir(live.projectPath, live.issueNumber);
    if (existsSync(join(dir, '.git'))) {
      return dir;
    }
    if (live.branchName === null) {
      throw new Error('PR 브랜치 이름이 없습니다');
    }
    const p = await projects.project(live.projectPath);
    events.emit(s.id, GIT, `작업트리가 없어 PR 브랜치 ${live.branchName} 에서 다시 만듭니다`);
    const made = await git.prepareFromBranch(p.path, p.httpUrl, live.branchName, live.issueNumber);
    const after = sessions.find(s.id);
    if (after === null || !PR_POLL_STATES.includes(after.state)) {
      await this.#c.host.cleanup(live); // 그 사이 중단·병합으로 끝났다 — 다시 만든 작업트리를 남기지 않는다
      throw new SessionLeftPrStage();
    }
    return made;
  }

  /**
   * 「CI 가 있는지」(§2-1): 필수 체크 → 이 PR 에서 도는 워크플로 → 다른 CI 설정 파일 → 없음. head 마다 답을 얻을 때까지 부른다(결과는 ci_detail.presence).
   * 확인하다 실패하면 null — 부르는 쪽이 이번 판정만 「있음」으로 본다(못 읽었는데 「CI 없음」으로 치면 로컬 검사로 넘어가 통과로 보일 수 있다).
   * 실패는 저장하지 않으니 다음 확인이 다시 묻는다. 같은 오류는 활동 로그에 한 번만 남긴다.
   * 기준 브랜치를 받지 못했거나(N6) 그 사이 세션이 끝났으면(N11) 판정하지 않고 던진다.
   */
  async ciPresence(s: IssueSession): Promise<CiPresence | null> {
    const { github, git, events } = this.#c.d;
    const base = prBaseOf(s);
    try {
      if (base === '') {
        throw new Error('PR 의 기준 브랜치를 모릅니다');
      }
      const required = await github.requiredChecks(s.projectPath, base);
      if (required.length > 0) {
        this.#c.lastPresenceError.delete(s.id);
        return { kind: 'required', names: required };
      }
      const dir = await this.prWorktree(s);
      await this.fetchBase(dir, base);
      const head = await git.filesAt(dir, 'HEAD', WORKFLOW_DIR);
      const baseFiles = await git.filesAt(dir, `origin/${base}`, WORKFLOW_DIR);
      const changed = await git.changedSince(dir, base);
      const disabled = await github.disabledWorkflows(s.projectPath);
      const names = workflowsApplying(head, baseFiles, base, changed, disabled, s.branchName ?? '');
      if (names.length > 0) {
        this.#c.lastPresenceError.delete(s.id);
        return { kind: 'workflow', names };
      }
      const other = await git.pathsAt(dir, 'HEAD', OTHER_CI_FILES);
      this.#c.lastPresenceError.delete(s.id);
      return other.length > 0 ? { kind: 'other', names: other } : { kind: 'none', names: [] };
    } catch (e) {
      if (e instanceof SessionLeftPrStage || e instanceof BaseFetchFailed) {
        throw e;
      }
      const msg = abbreviate(messageOf(e), 200);
      if (this.#c.lastPresenceError.get(s.id) !== msg) {
        this.#c.lastPresenceError.set(s.id, msg);
        events.emit(s.id, ERROR, `CI 설정 확인 실패 — CI 가 있다고 봅니다(다음 확인에서 다시): ${msg}`);
      }
      return null;
    }
  }

  /** 실패한 체크의 로그 끝(Actions 작업만, 앞 세 개). */
  async failureInfo(s: IssueSession, failed: readonly RollupCheck[]): Promise<NonNullable<CiDetail['failure']>> {
    const logs: { name: string; tail: string | null; url: string | null }[] = [];
    let fetched = 0;
    for (const c of failed.slice(0, 10)) {
      const actions = c.kind === 'run' && c.runId !== null && (c.url ?? '').includes('/actions/');
      if (actions && fetched < MAX_FAILURE_LOGS) {
        fetched++;
        logs.push({ name: c.name, tail: await this.#c.d.github.jobLogTail(s.projectPath, c.runId!, LOG_TAIL_LINES), url: c.url });
      } else {
        logs.push({ name: c.name, tail: null, url: c.url });
      }
    }
    return { names: failed.map((c) => c.name), logs };
  }
}
