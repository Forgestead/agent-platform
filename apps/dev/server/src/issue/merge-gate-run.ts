import type { MergeGateView } from '../api/agent.ts';
import { errorText } from '../ops/alerts.ts';
import { parseCiDetail } from './ci.ts';
import { ERROR, INFO, REMOTE } from './event-bus.ts';
import type { MergeMethod } from './github-client.ts';
import { isClosed } from './github-issues.ts';
import { pickMethod } from './github-pulls.ts';
import { type GateReadError, judgeGate } from './merge-gate.ts';
import { gateLines, gateWaitReason, heldNames, parseMergeGate } from './merge-gate-text.ts';
import type { PrContext } from './pr-context.ts';
import { messageOf, pushedOf } from './pr-shared.ts';
import type { SyncWhy } from './pr-sync.ts';
import { sameProject } from './project-settings.ts';
import type { RangeShape } from './range-shape.ts';
import { DONE, type IssueSession, MERGING, PR_REVIEWING, PR_STATES } from './session.ts';
import {
  abbreviate,
  REASON_AUTOMATION_OFF,
  REASON_LOCAL_REVIEW_PASSED,
  REASON_MESSAGE,
  REASON_REVIEW_PASSED,
  reasonAutoMergeError,
  reasonGateHeld,
  reasonObserveHold,
} from './texts.ts';

/** 자동 병합 관문이 `mergeStateStatus` UNKNOWN 을 다시 읽는 간격·횟수(계획 9-2 — 판정은 마지막 응답 하나로). */
const GATE_UNKNOWN_WAIT_MS = 10_000;
const GATE_UNKNOWN_RETRIES = 2;

/** 자동 병합 관문(리뷰 통과 뒤, 3.7.0): 평가하고 on 이면 병합한다. 판정 자체는 `merge-gate.ts` 의 순수 함수. */
export class MergeGateRun {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /**
   * 리뷰가 통과한 뒤(PR_REVIEWING — 이 head 의 리뷰 행이 pass): 자동 병합 관문(계획 9-2).
   * - PR 뒤 자동화가 꺼졌으면(설정·세션) 관문을 부르지 않고 「PR 뒤 자동화 꺼짐」, 모드 off 면 통과 글로 병합 대기(지금처럼, `#gateSkipped`).
   * - observe·on: 관문을 평가해 `merge_gate` 에 적는다 — on 이고 모두 통과면 자동 병합, 아니면 병합 대기(관찰 모드면 「자동이었다면 …」).
   * 관문 전체를 감싼다: 예외는 「관문 평가 오류」로 보류한다(병합하지 않는다 — 「리뷰가 온전히 돌지 않음」으로 적지 않는다).
   */
  async afterReviewPass(id: number, head: string, dir: string, base: string, files: readonly string[], local: boolean): Promise<void> {
    const { events, automation } = this.#c.d;
    const s = this.#c.review.stillReviewing(id);
    if (s === null || s.headSha !== head) {
      return;
    }
    const skip = this.#gateSkipped(s, local);
    if (skip !== null) {
      this.#c.wait.toMergeWait(s, skip);
      return;
    }
    try {
      await this.#mergeGate(id, head, dir, base, files, local);
    } catch (e) {
      const cur = this.#c.review.stillReviewing(id);
      if (cur === null || cur.headSha !== head) {
        return; // 중단·끝맺음·남의 커밋이 상태를 가져갔다(자동 병합 몸통의 오류는 몸통이 처리한다 — 여기는 PR_REVIEWING 일 때만)
      }
      events.emit(id, ERROR, `자동 병합 관문 평가 오류 — 병합하지 않고 사람에게: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      const names = ['관문 평가 오류'];
      this.#c.wait.toMergeWait(
        cur,
        this.#gateSkipped(cur, local) ?? (automation.autoMerge() === 'on' ? reasonGateHeld(names, local) : reasonObserveHold(names, local)),
      );
    }
  }

  /** 관문을 평가하지 않을 까닭: PR 뒤 자동화가 꺼졌다(설정·세션) → 「PR 뒤 자동화 꺼짐」, 모드 off → 통과 글. null 이면 평가한다. */
  #gateSkipped(s: IssueSession, local: boolean): string | null {
    if (!this.#c.host.prAutomationOn() || !s.prAutomation) {
      return REASON_AUTOMATION_OFF;
    }
    if (this.#c.d.automation.autoMerge() === 'off') {
      return local ? REASON_LOCAL_REVIEW_PASSED : REASON_REVIEW_PASSED;
    }
    return null;
  }

  /** 관문이 await 뒤에 볼 것: 아직 리뷰 중이고 같은 head 인가(중단·끝맺음·남의 커밋이 상태를 가져갔으면 false — 아무것도 쓰지 않고 물러난다). */
  #stillGating(id: number, head: string): boolean {
    const s = this.#c.review.stillReviewing(id);
    return s !== null && s.headSha === head;
  }

  /**
   * 관문 평가와 행선지(계획 9-2 의 순서): ① 느린 것(범위 모양·개발/배포 브랜치·이슈·병합 방식) → ② 맨 마지막에 PR 상태(UNKNOWN 이면 10초 뒤
   * 다시, 두 번까지 — 판정은 마지막 응답 하나로) → ③ await 없는 한 구간: 다시 읽어 리뷰 중·같은 head 인지 보고, 동기 항목(모드·자동화·멈춤·
   * 하루 상한·`merge_manual`·병합 시도·정책 시각)을 여기서 읽어 판정 → 새로 읽은 객체에 `merge_gate` 와 전이(MERGING + 시도 기록, 또는
   * MERGE_WAIT)를 함께 쓴다. 읽기 실패는 그 항목의 걸림이다(PR 상태를 읽지 못하면 평가할 수 없으니 던진다 — 부르는 쪽이 보류).
   */
  async #mergeGate(id: number, head: string, dir: string, base: string, files: readonly string[], local: boolean): Promise<void> {
    const { git, github, projects, events, automation, reviews } = this.#c.d;
    const s = this.#c.review.stillReviewing(id);
    if (s === null || s.headSha !== head || s.prNumber === null) {
      throw new Error('관문을 평가할 PR 이 없습니다');
    }
    const project = s.projectPath;
    const number = s.prNumber;
    const readError = (e: unknown): GateReadError => ({ error: e instanceof Error ? e.constructor.name : 'Error' });

    // ① 느린 것 — 읽기 실패는 그 항목의 걸림(오류 종류 이름만 남긴다)
    const shape: RangeShape | GateReadError = await git.rangeShape(dir, base).catch(readError);
    if (!this.#stillGating(id, head)) {
      return;
    }
    const patchId: string | null | GateReadError = await git.patchId(dir, base).catch(readError);
    if (!this.#stillGating(id, head)) {
      return;
    }
    const basis = await projects.branchBasis(project).catch(readError);
    if (!this.#stillGating(id, head)) {
      return;
    }
    const issue = await github.issue(project, s.issueNumber).then((i) => ({ open: !isClosed(i) }), readError);
    if (!this.#stillGating(id, head)) {
      return;
    }
    const method = pickMethod(projects.mergeMethod(project), await github.mergeOptions(project).catch(() => null));
    if (!this.#stillGating(id, head)) {
      return;
    }

    // ② 맨 마지막에 PR 상태. UNKNOWN(GitHub 이 아직 계산 중)이면 기다렸다 다시 — 기다리는 동안 중단·끝맺음이 신호로 깨운다
    let st = await github.pullStatus(project, number);
    let reads = 1;
    while (st.mergeStateStatus === 'UNKNOWN' && !st.merged && st.state === 'OPEN' && reads <= GATE_UNKNOWN_RETRIES) {
      if (!this.#stillGating(id, head)) {
        return;
      }
      const wake = new AbortController();
      this.#c.gateWaits.set(id, wake);
      events.emit(
        id,
        INFO,
        `자동 병합 관문: 병합 가능 상태를 GitHub 이 아직 계산 중(UNKNOWN) — ${GATE_UNKNOWN_WAIT_MS / 1000}초 뒤 다시 읽습니다`,
      );
      try {
        await this.#c.sleep(GATE_UNKNOWN_WAIT_MS, wake.signal);
      } finally {
        if (this.#c.gateWaits.get(id) === wake) {
          this.#c.gateWaits.delete(id);
        }
      }
      if (wake.signal.aborted || !this.#stillGating(id, head)) {
        return;
      }
      st = await github.pullStatus(project, number);
      reads += 1;
    }

    // ③ await 없는 한 구간
    const cur = this.#c.review.stillReviewing(id);
    if (cur === null || cur.headSha !== head) {
      return;
    }
    if (st.merged || st.state === 'CLOSED') {
      // 관문 전에 이미 끝났다(봇이 부르지 않은 병합·닫힘) — 확인과 같은 끝맺음
      events.emit(id, REMOTE, `자동 병합 관문: PR 이 이미 ${st.merged ? '병합됨' : '닫힘'} — 끝맺습니다`);
      this.#c.wait.githubEnded(cur, {
        kind: 'ended',
        merged: st.merged,
        mergeSha: st.mergeCommitSha,
        head: st.headRefOid,
        mergedAt: st.mergedAt ?? null,
      });
      return;
    }
    const skip = this.#gateSkipped(cur, local); // 평가하는 사이 설정을 바꿨을 수 있다
    if (skip !== null) {
      this.#c.wait.toMergeWait(cur, skip);
      return;
    }
    const now = this.#c.now();
    const row = reviews.latestForHead(id, head);
    const view = judgeGate({
      mode: automation.autoMerge() === 'on' ? 'on' : 'observe',
      at: now,
      head,
      project,
      baseBranch: cur.baseBranch,
      workType: cur.workType,
      mergeManual: cur.mergeManual,
      mergeTried: this.#c.policy.mergeTried(cur),
      pushedShas: pushedOf(cur),
      ciState: cur.ciState,
      ciDetail: parseCiDetail(cur.ciDetail),
      prOpenedAt: cur.prOpenedAt?.getTime() ?? null,
      policyAt: automation.policyAt(),
      basis,
      autoMergeDeploy: projects.autoMergeDeploy(project),
      targetProject: projects.projects().some((p) => sameProject(p, project)),
      issue,
      review:
        row === null ? null : { verdict: row.verdict, engine: row.engine, level: row.level, denials: row.denials, patchId: row.patchId },
      patchId,
      rangeFiles: files,
      shape,
      riskPatterns: automation.riskPatterns(),
      maxDiffLines: automation.maxDiffLines(),
      maxDiffFiles: automation.maxDiffFiles(),
      status: st,
      statusReads: reads,
      paused: automation.mergePausedRead(),
      dailyCap: automation.mergeDailyCap(),
      todayAuto: this.#todayAutoMerges(id, now),
      previous: parseMergeGate(cur.mergeGate),
    });
    cur.mergeGate = JSON.stringify(view);
    events.emit(
      id,
      INFO,
      view.wouldMerge ? `${gateLines(view)[0]}` : `${gateLines(view)[0]} — ${heldNames(view).join(', ')}`,
      gateLines(view).join('\n'),
    );
    if (view.mode === 'on' && view.wouldMerge && this.#c.host.hasUnreadMessage(id)) {
      this.#c.wait.toMergeWait(cur, REASON_MESSAGE);
      return;
    }
    if (view.mode === 'on' && view.wouldMerge) {
      // 시도 기록을 전이와 함께 쓴다 — 응답을 못 받거나 재기동해도 그 head 로 병합된 것을 보면 자동 병합으로 적고, 다른 세션의 하루 상한이 센다
      cur.mergeAttemptSha = head;
      cur.mergeAttemptAt = new Date(now);
      cur.mergeAttemptKind = 'auto';
      cur.waitReason = null;
      this.#c.host.transition(cur, MERGING);
      await this.#autoMerge(id, head, method, local);
      return;
    }
    const sync = this.#syncInstead(cur, view, st.mergeStateStatus);
    if (sync !== null) {
      events.emit(id, INFO, sync === 'behind' ? '기준 브랜치보다 뒤처짐 — 봇이 합쳐 따라잡습니다' : '충돌 — 기준 브랜치를 합쳐 풉니다');
      this.#c.sync.start(cur, sync); // PR_FIXING — `merge_gate` 는 함께 쓴다(전이가 저장한다)
      return;
    }
    this.#c.wait.toMergeWait(cur, gateWaitReason(view, local));
  }

  /**
   * 병합 대기 대신 기준 브랜치 합치기로 갈 까닭(3.9.0). 충돌(DIRTY)은 모드와 무관하게(CI 확인의 충돌과 같다), 뒤처짐(BEHIND)은 on 이고
   * 「병합 가능 상태」 하나만 걸렸을 때만 — 다른 항목이 걸린 PR 을 따라잡게 해도 병합하지 않는다. 회차·자동화는 `refusal` 이 본다.
   */
  #syncInstead(s: IssueSession, view: MergeGateView, state: string | null): SyncWhy | null {
    const why: SyncWhy | null =
      state === 'DIRTY'
        ? 'dirty'
        : state === 'BEHIND' && view.mode === 'on' && view.items.every((i) => i.ok || i.key === 'state')
          ? 'behind'
          : null;
    return why !== null && this.#c.sync.refusal(s, why) === null ? why : null;
  }

  /**
   * 오늘(이 PC 시간대의 자정부터) 자동 병합한 수 + 결과를 아직 모르는 다른 세션의 자동 병합 시도 수(하루 상한 — 계획 9-2 의 7).
   * 시도 = 지금 자동 병합 중(MERGING)이거나, 오늘 시도했는데 응답을 받지 못해(UNKNOWN) 시도 기록을 남긴 채 PR 단계에 있는 세션 —
   * GitHub 이 늦게 병합을 끝낼 수 있으니 병합한 것으로 센다(PR #33 리뷰). 끝난 세션을 다시 시작하면 그 세션의 병합 기록이
   * 지워져 여기서 빠진다(알려진 차이).
   */
  #todayAutoMerges(id: number, now: number): number {
    const midnight = new Date(now);
    midnight.setHours(0, 0, 0, 0);
    const since = midnight.getTime();
    let n = 0;
    for (const s of this.#c.d.sessions.findInStates([DONE, ...PR_STATES])) {
      if (s.id === id) {
        continue;
      }
      if (s.mergeKind !== null) {
        if (s.mergeKind === 'auto' && s.mergedAt !== null && s.mergedAt.getTime() >= since) {
          n += 1;
        }
      } else if (
        s.mergeAttemptKind === 'auto' &&
        (s.state === MERGING || (s.mergeAttemptAt !== null && s.mergeAttemptAt.getTime() >= since))
      ) {
        n += 1;
      }
    }
    return n;
  }

  /**
   * 자동 병합(관문을 모두 지났다 — 세션은 MERGING, 시도 기록을 적었다). 몸통은 사람 병합과 같다(`mergeCore`).
   * 예상하지 못한 예외로 MERGING 에 갇히지 않게 감싼다(병합 호출이 나갔는지 모르니 시도 기록은 둔다 — 다음 확인이 본다).
   */
  async #autoMerge(id: number, sha: string, method: MergeMethod, local: boolean): Promise<void> {
    const { events, sessions } = this.#c.d;
    try {
      await this.#c.merge.mergeCore(id, sha, { kind: 'auto', from: PR_REVIEWING, method, local });
    } catch (e) {
      events.emit(id, ERROR, `자동 병합 처리 오류: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      const cur = sessions.find(id);
      if (cur !== null && cur.state === MERGING) {
        if (this.#c.abortRequested.has(id)) {
          this.#c.wait.abortNotApplied(cur);
        }
        this.#c.wait.toMergeWait(cur, reasonAutoMergeError(messageOf(e)));
      }
    } finally {
      this.#c.abortRequested.delete(id);
    }
  }
}
