import { log } from '@forgestead/agent-core/log.ts';

import type { ActionResult } from '../api/common.ts';
import { parseCiDetail } from './ci.ts';
import { ERROR, INFO, REMOTE, REPLY } from './event-bus.ts';
import { gateLines, parseMergeGate } from './merge-gate.ts';
import type { PrContext } from './pr-context.ts';
import { messageOf, PFX, prBaseOf, type PrOutcome } from './pr-shared.ts';
import { ABORTED, CI_WAIT, DONE, type IssueSession, MERGE_WAIT, MERGING, PR_FIXING, PR_REVIEWING, sessionRef } from './session.ts';
import { abbreviate, ciLine, isApproveOrVerify, isPassedReason, MERGE, mergeWaitText, shortSha } from './texts.ts';

/** 병합 대기 묶음 재촉 간격(정한 것 (m)) — 병합 대기는 세션마다 재촉하지 않는다. */
const MERGE_DIGEST_MS = 24 * 3_600_000;

/** 묶음 재촉에 넣는 병합 대기: 이보다 오래 기다린 것만(들어간 시각 `merge_wait_since` 기준 — N9). */
const MERGE_DIGEST_MIN_WAIT_MS = 6 * 3_600_000;

/** 병합 대기: 들어가기·알림·GitHub 쪽 끝맺음·사람의 답·묶음 재촉, 그리고 PR 단계의 중단. */
export class PrWait {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /**
   * 사람 판단으로: 까닭을 남기고, 사람이 불려 온 세션으로 표시하고, 대기 세대를 올려 알린다. 칸이 비므로 다음 건.
   * `next: false` — 칸 고르기(`#startNextIfIdle`) 안·기동 정리 안에서 부를 때(되부름·칸 넘침 방지).
   * 병합 대기에 들어가는 길은 이것과 `#apply` 의 다른 커밋 재진입뿐이다 — 들어간 시각을 따로 잴 때(N9) 이 두 곳에 건다.
   */
  toMergeWait(s: IssueSession, reason: string, options: { readonly next?: boolean } = {}): void {
    s.waitReason = reason;
    s.mergeManual = true;
    s.mergeWaitSince = new Date(this.#c.now()); // 묶음 재촉의 기다린 시간(N9) — updated_at 은 10분 확인이 바꾼다
    this.#c.rerunAfterPass.delete(s.id); // 새로 알린다 — 「통과였다가 다시 도는 중」은 이 알림 뒤의 일만 센다
    this.#c.host.transition(s, MERGE_WAIT);
    this.announceMergeWait(s);
    if (options.next !== false) {
      this.#c.host.startNextIfIdle();
    }
  }

  /** 병합 대기 알림. `note`: 첫 줄 아래에 싣는 덧붙임(까닭은 그대로인데 다시 알리는 이유). */
  announceMergeWait(s: IssueSession, note: string | null = null): void {
    const detail = parseCiDetail(s.ciDetail);
    const mergeState = detail !== null && detail.headSha === s.headSha ? detail.mergeState : null; // 다른 head 의 값은 쓰지 않는다(I2)
    // 이 head 의 관문 평가를 까닭이 통과 계열일 때만 싣는다 — CI 가 늦게 실패해 다시 알릴 때 「자동이었다면 병합」이 함께 나가지 않게
    const evaluated = parseMergeGate(s.mergeGate);
    const gate = evaluated !== null && evaluated.headSha === s.headSha && isPassedReason(s.waitReason) ? evaluated : null;
    this.#c.host.notifyWait(
      s,
      PFX +
        mergeWaitText({
          ref: sessionRef(s),
          title: s.issueTitle,
          reason: s.waitReason ?? '',
          prUrl: s.prUrl,
          headSha: s.headSha,
          base: s.baseBranch,
          mergeState,
          ci: ciLine(detail, s.headSha),
          note,
          gate: gate === null ? null : gateLines(gate), // 둘째 줄부터(첫 줄은 수준을 정한다)
          port: this.#c.d.port,
          sessionId: s.id,
        }),
      { sha: s.headSha, base: s.baseBranch, blocked: mergeState === 'BLOCKED' },
    );
  }

  /**
   * GitHub 에서 PR 이 끝났다(병합·닫힘): 상태를 **동기로** 바꾼 뒤 끝맺음(이슈 닫기·브랜치·작업트리)을 돌린다.
   * 그 세션의 작업이 지금 돌고 있으면(방금 끝낸 수정 세션) 그 뒤에 잇고, 아니면 바로 — 칸을 기다리며 줄 선 답변·수정 뒤에 밀리지 않는다(N4).
   * 줄 서 있던 작업은 차례가 오면 상태가 바뀐 것을 보고 물러난다.
   */
  githubEnded(s: IssueSession, o: Extract<PrOutcome, { kind: 'ended' }>): void {
    const { events, agent, notifier } = this.#c.d;
    const id = s.id;
    const from = s.state;
    this.#c.check.forgetPrChecks(id);
    if (from === PR_FIXING && s.claudeSessionId !== null && agent.kill(s.claudeSessionId)) {
      events.emit(id, INFO, 'GitHub 에서 PR 이 끝나 돌던 수정 세션을 종료');
    }
    if (from === PR_REVIEWING) {
      this.#c.review.killReview(id, 'GitHub 에서 PR 이 끝나');
    }
    const settle = (task: () => Promise<void>): void =>
      this.#c.queue.isBusy(id) ? this.#c.queue.submitFor(id, task, { slot: false }) : this.#c.queue.submit(task);
    if (!o.merged) {
      s.lastError = 'PR 이 병합 없이 닫힘';
      events.emit(id, REMOTE, 'PR 이 GitHub 에서 병합 없이 닫힘');
      this.#c.host.transition(s, ABORTED);
      settle(async () => {
        await this.#c.host.cleanup(s);
        notifier.sendSelf(`${PFX}중단됨 ${sessionRef(s)} (PR 이 병합 없이 닫힘). 브랜치는 남겼습니다. 다시 시작: 이슈 ${sessionRef(s)}`);
        this.#c.host.startNextIfIdle();
      });
      return;
    }
    const kind = this.#c.merge.mergeKindOf(s, from, o.head, o.mergedAt ?? null);
    events.emit(id, REMOTE, `GitHub 에서 병합됨${kind === 'unexpected' ? ' — 봇이 부르지 않은 병합' : ''} (${shortSha(o.mergeSha)})`);
    this.#c.host.transition(s, MERGING);
    settle(() => this.#c.merge.afterMerge(id, o.mergeSha, kind, from));
  }

  /**
   * 병합 대기의 답(§1-4). 상태·diff·중단은 `#handleReply` 가 앞에서 처리했다.
   * - 「병합」: 글로 왔으면(`mergeSha` null) 지금 head 를 실은 확인 카드부터(N1), 확인 버튼·화면 버튼이면 실어 온 head 로 병합.
   * - 「진행」·「검증」(`피드백:` 없이): 병합·검증으로 읽지 않고 안내만(정한 것 (ak) — 병합 대기의 CI 는 GitHub 이 돌린다).
   * - 그 밖: 피드백 → PR_FIXING(사람이 부른 수정 — 자동 회차를 세지 않는다). Claude 는 작업 줄 자리를 기다린다(정한 것 (g)).
   */
  async mergeWaitReply(s: IssueSession, raw: string, key: string, feedback: boolean, mergeSha: string | null): Promise<void> {
    const { events } = this.#c.d;
    const id = s.id;
    if (!feedback && MERGE.has(key)) {
      if (mergeSha === null) {
        this.#askMergeConfirm(s);
      } else {
        await this.#c.merge.mergeGuarded(s, mergeSha);
      }
      return;
    }
    if (!feedback && isApproveOrVerify(raw)) {
      this.refuseInMergeWait(s, raw); // 받는 곳(`deliverReply`·`injectReply`)이 먼저 거른다 — 여기까지 온 것도 같은 안내로
      return;
    }
    s.feedbackRounds += 1;
    s.waitReason = null;
    this.#c.host.transition(s, PR_FIXING);
    events.emit(id, INFO, '병합 대기 피드백 — 같은 수정 세션이 고쳐 PR 에 커밋을 더합니다(작업 줄 자리를 기다림)');
    this.#c.queue.submitFor(id, () => this.#c.fix.prFix(id, { kind: 'human', feedback: raw }));
  }

  /**
   * 병합 대기에 온 「진행」·「검증」(정한 것 (ak)): 병합·검증으로 읽지 않고 안내만 한다.
   * 화면에서는 「병합」을 적어도 받지 않으니(버튼만) 메신저의 답 꼴과 화면의 버튼을 함께 적는다.
   */
  refuseInMergeWait(s: IssueSession, raw: string): void {
    const ref = sessionRef(s);
    this.#c.d.events.emit(s.id, INFO, `병합 대기 답변 — 병합·피드백이 아니라 적용하지 않음: ${abbreviate(raw, 80)}`);
    this.#c.d.notifier.sendSelf(
      `${PFX}${ref} 는 병합 대기입니다 — 「${abbreviate(raw, 20)}」은 병합으로 읽지 않습니다. ` +
        `병합하려면 메신저에서 「병합 ${ref}」(화면에서는 「병합」 버튼), 고치게 하려면 「${ref} 피드백: …」.`,
    );
  }

  /** 메신저 글 「병합」(N1): 바로 병합하지 않고 지금 head 를 실은 확인 카드를 보낸다 — 카드의 [병합]이 그 head 그대로일 때만 병합한다. */
  #askMergeConfirm(s: IssueSession): void {
    const base = prBaseOf(s);
    this.#c.d.events.emit(s.id, INFO, `「병합」 — 확인 카드를 보냄(head ${shortSha(s.headSha)})`);
    this.#c.d.notifier.sendConfirm(
      `${PFX}「${sessionRef(s)}」 ${shortSha(s.headSha)} 를 ${base} 에 병합할까요?\n[병합]을 누르면 이 head 그대로일 때만 병합합니다. 화면: ${this.#c.host.dashboardUrl(s)}`,
      { sessionId: s.id, ref: sessionRef(s), state: s.state, generation: this.#c.host.waitGeneration(s.id), sha: s.headSha, base },
    );
  }

  /**
   * 화면의 「병합」 버튼(§1-4·§6-4): 화면이 보여 준 head SHA 와 함께 온다. 병합 대기이고 그 SHA 가 지금 head 일 때만 받는다.
   * 작업 줄 자리를 기다리지 않는다(정한 것 (g)). 두 번 눌러도 두 번째는 `#handleReply` 가 버린다(상태·세대가 바뀜).
   */
  mergeFromPage(id: number, sha: string): ActionResult {
    if (!this.#c.config.enabled) {
      return { ok: false, result: '이슈 에이전트가 비활성 상태입니다.' };
    }
    const s = this.#c.d.sessions.find(id);
    if (s === null || s.state !== MERGE_WAIT) {
      const what = s === null ? `세션 ${id}` : `${sessionRef(s)}(지금 ${s.state})`;
      return { ok: false, result: `${what} 는 병합 대기가 아닙니다. 화면을 새로고침해 주세요.` };
    }
    if (sha !== s.headSha) {
      return {
        ok: false,
        result: `PR head 가 바뀌었습니다(보신 것 ${shortSha(sha)} → 지금 ${shortSha(s.headSha)}). 화면을 새로고침해 바뀐 내용을 확인해 주세요.`,
      };
    }
    const generation = this.#c.host.waitGeneration(id);
    log.info(`이슈 ${sessionRef(s)} 병합 요청(화면)`);
    this.#c.d.events.emit(id, REPLY, `화면 병합 버튼: head ${shortSha(sha)}`);
    this.#c.queue.submitFor(id, () => this.#c.host.handleReply(id, '병합', MERGE_WAIT, generation, null, false, sha), { slot: false });
    return { ok: true, result: `${sessionRef(s)} 병합을 시작합니다(${shortSha(sha)} → ${prBaseOf(s)}).` };
  }

  /**
   * 병합 대기 묶음 재촉(정한 것 (m)): 마지막 묶음에서 24시간이 지났고 6시간 넘게 기다린 병합 대기가 있으면 버튼 없는 알림 하나.
   * 기다린 시간은 병합 대기에 들어간 시각(`merge_wait_since`, N9)부터 잰다. 확인 대기 재촉을 껐으면(`ISSUE_WAIT_REMIND_MS=0`) 보내지 않는다.
   */
  mergeDigest(): void {
    if (this.#c.config.waitRemindMs <= 0) {
      return;
    }
    const now = this.#c.now();
    if (now - this.#c.lastDigestAt < MERGE_DIGEST_MS) {
      return;
    }
    const since = (s: IssueSession): number => (s.mergeWaitSince ?? s.updatedAt).getTime();
    const old = this.#c.d.sessions.findInStates([MERGE_WAIT]).filter((s) => now - since(s) >= MERGE_DIGEST_MIN_WAIT_MS);
    if (old.length === 0) {
      return;
    }
    this.#c.lastDigestAt = now;
    const lines = old
      .slice(0, 10)
      .map((s) => `• ${sessionRef(s)} (${Math.floor((now - since(s)) / 3_600_000)}시간) ${abbreviate(s.waitReason ?? '', 60)}`);
    // 첫 줄의 「기다리고」로 알림함 수준이 wait 다
    this.#c.d.notifier.sendSelf(
      `${PFX}⏰ 병합 대기 ${old.length}건이 기다리고 있습니다(하루 한 번 알림)\n${lines.join('\n')}${old.length > 10 ? `\n…외 ${old.length - 10}건` : ''}` +
        `\n답변: 「병합 <대상>」 / 「<대상> 피드백: …」 / 「<대상> 중단」  (화면 http://localhost:${this.#c.d.port}/agent)`,
    );
  }

  /**
   * PR 단계의 중단 요청(§5 「중단」). 돌려주는 값: 접수 결과 문구.
   * - MERGING: 표시만 — 병합 호출이 끝난 뒤 병합됐으면 DONE(「중단 요청이 늦어 이미 병합됨」), 병합되지 않은 것이 확실하면 ABORTED.
   * - 이 세션의 작업(PR 리뷰·PR 수정·답 처리)이 돌고 있음: 표시 + 돌던 Claude(수정 세션·리뷰 세션)를 끝냄 → 그 작업이 물러난 뒤 줄 선 `#abort`(자리 없이)가 닫는다.
   * - 돌고 있는 작업이 없음(CI_WAIT·MERGE_WAIT·자리를 기다리는 사람 피드백): 바로 닫는다 — 줄 선 작업·진행 중인 확인은 상태를 보고 물러난다.
   */
  async requestAbortPr(s: IssueSession, reason: string): Promise<string> {
    const { agent, events } = this.#c.d;
    const id = s.id;
    if (s.state === MERGING) {
      this.#c.abortRequested.add(id); // #humanMerge·#afterMerge 가 결과를 보고 처리한다
      events.emit(id, INFO, '중단 요청 — 병합 호출이 끝난 뒤 결과를 보고 처리합니다');
      return `${sessionRef(s)} 는 병합 호출 중입니다. 호출이 끝나면 병합되지 않았을 때만 중단합니다.`;
    }
    if (this.#c.queue.isBusy(id)) {
      this.#c.abortRequested.add(id);
      let killed = s.claudeSessionId !== null && agent.kill(s.claudeSessionId);
      // 리뷰 세션은 수정 세션과 다른 id 다 — 이것도 끝내야 리뷰가 끝날 때까지(상한 60분) 중단이 밀리지 않는다
      const review = this.#c.reviewSessions.get(id);
      if (review !== undefined) {
        killed = agent.kill(review) || killed;
      }
      this.#c.gateWaits.get(id)?.abort(); // 자동 병합 관문의 기다림도 끊는다 — 20초까지 중단이 밀리지 않게
      if (killed) {
        events.emit(id, INFO, '중단 요청 — 실행 중인 Claude 프로세스 종료');
      }
      this.#c.queue.submitFor(id, () => this.#c.host.abort(id, reason), { slot: false });
      return `${sessionRef(s)} 중단 요청을 접수했습니다.${killed ? ` (실행 중이던 ${s.state === PR_REVIEWING ? '리뷰를' : '수정을'} 종료합니다)` : ''}`;
    }
    await this.abortPr(s, reason);
    return `${sessionRef(s)} 중단 요청을 접수했습니다.`;
  }

  /**
   * PR 단계 중단: 먼저 ABORTED 로(줄 선 작업·확인 결과가 상태를 보고 물러난다) → PR 에 코멘트 → 작업트리 지움.
   * PR·브랜치는 남기고 이슈는 닫지 않는다. PR_FIXING 이었어도 원격에 맞추지 않는다(정한 것 (ai)). 바깥 호출 실패는 오류 이벤트만.
   * `s` 는 방금 읽은 세션이어야 한다(상태를 그대로 덮어쓴다).
   */
  async abortPr(s: IssueSession, reason: string): Promise<void> {
    const { events, github, notifier } = this.#c.d;
    const id = s.id;
    this.#c.check.forgetPrChecks(id);
    s.lastError = reason;
    events.emit(id, INFO, `중단 (${reason}) — PR·브랜치는 남기고 작업트리를 지웁니다`);
    this.#c.host.transition(s, ABORTED);
    if (s.prNumber !== null) {
      try {
        await github.comment(
          s.projectPath,
          s.prNumber,
          `:robot: 자동 처리 중단 (${reason}) — PR·브랜치는 그대로 둡니다.\n\n_${this.#c.host.agentName()} 이슈 에이전트_`,
        );
        events.emit(id, REMOTE, `PR #${s.prNumber} 에 중단 코멘트 남김`);
      } catch (e) {
        events.emit(id, ERROR, `PR 코멘트 실패: ${abbreviate(messageOf(e), 200)}`);
      }
    }
    await this.#c.host.cleanup(s);
    notifier.sendSelf(
      `${PFX}중단됨 ${sessionRef(s)} (${reason}). PR·브랜치는 남겼습니다: ${s.prUrl ?? ''}\n다시 시작: 이슈 ${sessionRef(s)}`,
    );
    this.#c.host.startNextIfIdle();
  }

  /** 병합 호출 중에 온 중단을 적용하지 못했다(병합 결과를 모른다) — 알리고 표시는 지운다(부르는 쪽이 병합 대기·CI 확인으로 보낸다). */
  abortNotApplied(s: IssueSession): void {
    this.#c.abortRequested.delete(s.id);
    this.#c.d.events.emit(s.id, INFO, '중단 요청 적용 안 함 — 병합 결과를 알 수 없음(병합됐을 수 있음)');
    this.#c.d.notifier.sendSelf(
      `${PFX}⚠️ ${sessionRef(s)} 중단 요청은 병합 결과를 알 수 없어 적용하지 않았습니다 — 병합됐는지 다음 확인이 본 뒤에 다시 중단해 주세요.`,
    );
  }
}
