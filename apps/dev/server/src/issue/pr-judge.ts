import { log } from '@forgestead/agent-core/log.ts';

import type { CiDetail, CiPresence } from '../api/agent.ts';
import { errorText } from '../ops/alerts.ts';
import {
  cancelledOnly,
  LOG_TAIL_LINES,
  NO_CI_GRACE_MS,
  NO_RUN_MS,
  parseCiDetail,
  type PullStatus,
  rollupVerdict,
  tailLines,
  toCheckViews,
} from './ci.ts';
import { ERROR, INFO } from './event-bus.ts';
import type { PrContext } from './pr-context.ts';
import { BaseFetchFailed, messageOf, prBaseOf, type PrOutcome, pushedOf, SessionLeftPrStage } from './pr-shared.ts';
import { CI_WAIT, type IssueSession, MERGE_WAIT, PR_FIXING, PR_REVIEWING, sessionRef } from './session.ts';
import {
  abbreviate,
  ciTurnedFailedNote,
  isCancelledReason,
  isCiReason,
  isPassedReason,
  isTriedFailedReason,
  REASON_AUTOMATION_OFF,
  REASON_CI_PASSED,
  REASON_CI_RUNNING,
  REASON_DIRTY,
  REASON_NO_CHECKS,
  REASON_NO_RUN,
  reasonCancelled,
  reasonCheckError,
  reasonChecksUnreadable,
  reasonCiChanged,
  reasonFixMax,
  reasonHeadBehind,
  reasonLocalNotRun,
  reasonTimeout,
  reasonTriedFailed,
} from './texts.ts';

/** CI 가 없을 때의 검사 명령 줄 — 한 번에 하나(N7: 빌드·시험이 Claude 세션들과 함께 여럿 돌지 않게). */
const LOCAL_CHECK_LINE = 'pr-local-check';

/** CI 유무를 확인하지 못한 판정에 쓰는 값 — 「있음」으로 본다. 기록(`ci_detail.presence`)에는 넣지 않는다. */
const PRESENCE_UNKNOWN: CiPresence = { kind: 'other', names: ['(확인 실패)'] };

/** 병합 대기에서 지금 체크로 다시 정하는 CI 표시(`ci_state`). 로컬 검사 판정(local_*)·「확인할 수 없음」(none)·비어 있음(다른 커밋)은 그대로 둔다. */
// `stay` 의 `alert`: 병합 대기의 까닭이 CI 에서 나온 것이 아닌데(리뷰를 건너뜀·리뷰 지적·반박 …) 같은 head 의 CI 가 실패로 바뀌었다 — 까닭 글은
// 그대로 두고, 대기 세대를 올려 이 글을 알림 둘째 줄에 실어 한 번 다시 알린다(앞 알림의 병합 버튼·확인 카드가 먹지 않게).

const REDERIVED_CI_STATES: readonly string[] = ['success', 'failure', 'pending', 'timeout', 'no_run'];

/** PR 확인의 판정: 병합·닫힘·head 비교·CI(rollup)·검사 명령. 쓰지 않고 결과(`PrOutcome`)만 돌려준다. */
export class PrJudge {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /**
   * 한 번의 판정: 병합 → 닫힘 → (PR_FIXING 은 여기까지) → head 비교 → (PR_REVIEWING 은 여기까지) → 체크를 읽지 못한 응답 → 병합 대기 → 충돌 → CI.
   * `s` 는 확인을 시작할 때 읽은 것이다 — 결과는 `#apply` 가 다시 읽어 상태·head 가 그대로일 때만 쓴다.
   */
  async evaluate(s: IssueSession, st: PullStatus): Promise<PrOutcome> {
    if (st.merged) {
      return { kind: 'ended', merged: true, mergeSha: st.mergeCommitSha, head: st.headRefOid, mergedAt: st.mergedAt ?? null };
    }
    if (st.state === 'CLOSED') {
      return { kind: 'ended', merged: false, mergeSha: null, head: st.headRefOid };
    }
    if (s.state === PR_FIXING) {
      return { kind: 'stay', ciState: s.ciState, detail: null }; // 수정 중에는 병합·닫힘만 본다
    }
    const prev = parseCiDetail(s.ciDetail);
    if (st.headRefOid !== s.headSha) {
      if (st.headRefOid !== '' && !pushedOf(s).includes(st.headRefOid)) {
        // 봇이 올리지 않은 커밋 — 기록은 새 head 의 체크로(I2)
        return { kind: 'foreign', head: st.headRefOid, detail: this.#baseDetail(st, prev) };
      }
      const pushed = pushedOf(s);
      const at = s.headSha === null ? -1 : pushed.indexOf(s.headSha);
      if ((s.state === CI_WAIT || s.state === MERGE_WAIT) && at >= 0 && pushed.indexOf(st.headRefOid) > at) {
        // 봇이 푸시 전에 적은 뒤따르는 커밋(C7): 푸시한 뒤 `head_sha` 를 옮기기 전에 끊겼다(재기동·응답만 잃은 푸시) — 그 head 를 이어 간다
        return { kind: 'botHead', head: st.headRefOid, detail: this.#baseDetail(st, prev) };
      }
      // 빈 값이거나 봇이 앞에 올린 head: GitHub 이 새 푸시를 아직 반영하지 않았다(또는 누가 되돌렸다) — 판정하지 않는다(I1).
      // 그 응답의 체크는 앞 커밋의 것이라 새 head 에 붙이지 않는다. 10분 넘게 이어지면 사람에게
      const behind = s.state === CI_WAIT && this.#c.now() - (s.ciSince?.getTime() ?? this.#c.now()) > NO_RUN_MS;
      return behind
        ? { kind: 'wait', reason: reasonHeadBehind(st.headRefOid), ciState: s.ciState ?? 'pending', detail: null }
        : { kind: 'stay', ciState: s.ciState, detail: null };
    }
    if (s.state === PR_REVIEWING) {
      // 리뷰 중에는 병합·닫힘·남의 커밋만 본다(CI 는 통과한 뒤다 — 다시 판정하지 않는다). 남의 커밋은 위에서 `foreign` 으로 나갔다
      return { kind: 'stay', ciState: s.ciState, detail: null };
    }
    // 여기부터는 GitHub 의 head 가 세션의 head 와 같다 — `#baseDetail`·`#judgeCi` 는 이때만 부른다(I1)
    const unreadable = st.checksError ?? null;
    if (unreadable !== null) {
      return this.#checksUnreadable(s, st, unreadable);
    }
    this.#c.checksUnreadableSince.delete(s.id);
    const detail = this.#baseDetail(st, prev);
    if (s.state === MERGE_WAIT) {
      return this.#mergeWaitCi(s, st, detail); // 사람을 기다린다 — 체크·mergeState 와 CI 표시만 새로 쓴다(I2)
    }
    if (st.mergeStateStatus === 'DIRTY') {
      return this.#dirty(s, s.ciState ?? 'pending', detail);
    }
    return this.#judgeCi(s, st, detail);
  }

  /**
   * 병합 대기의 확인(같은 head): 지금 체크로 CI 표시를 다시 정한다 — 「CI 통과」로 알린 뒤 늦게 끝난 작업이 실패해도(뒤 작업의 체크는
   * 앞 작업이 끝난 뒤에야 생긴다) 화면이 「CI 통과」로 남지 않게. 수정을 시작하거나 병합 대기를 떠나지는 않는다(사람이 불려 와 있다).
   * - 표시: 통과 → success, 실패 → failure, 도는 중 → pending(시간 초과로 넘긴 것은 timeout 그대로), 체크 없음 → 그대로.
   * - 까닭이 CI 에서 나온 것이면(`isCiReason`) 바뀐 결과로 고쳐 쓴다(`flip`). 다른 까닭(다른 커밋·반박·리뷰를 건너뜀·리뷰 지적 …)은 글을 그대로 둔다
   *   — 다만 CI 가 통과에서 실패로 뒤집혔으면(통과 → 실패, 통과 → 다시 도는 중 → 실패) 까닭 그대로 대기 세대를 올려 한 번 다시 알린다(`alert`):
   *   「CI 통과」가 실린 앞 알림의 병합 버튼·확인 카드가 실패한 PR 을 병합하지 않게. 통과한 적 없이 도는 중 → 실패(충돌로 넘어온 세션 등)와
   *   이미 실패인 표시(같은 실패·이름만 바뀜)는 조용히 둔다.
   * - 판정이 통과이고 까닭이 「통과로 알린 까닭」(`isPassedReason`)이면 그대로 둔다 — 「CI·리뷰 통과」·「리뷰 꺼짐」이 덮이지 않게.
   *   그 밖의 CI 까닭(실패·도는 중·시간 초과·읽지 못함)이 통과로 읽혔으면 고쳐 쓰고 알린다(`#latePassReason`) — 표시가 이미 success 여도:
   *   통과 상태로 리뷰 차례를 기다리던 세션이 「체크/상태를 읽지 못함」으로 병합 대기에 왔다가 다시 읽힌 경우다(그대로 두면 「읽지 못했습니다」가
   *   영영 남는다). 리뷰는 다시 돌리지 않는다(사람이 불려 와 있다).
   */
  #mergeWaitCi(s: IssueSession, st: PullStatus, detail: CiDetail): PrOutcome {
    if (s.ciState === null || !REDERIVED_CI_STATES.includes(s.ciState)) {
      return { kind: 'stay', ciState: s.ciState, detail };
    }
    const verdict = rollupVerdict(st.checks, detail.presence?.kind === 'required' ? detail.presence.names : [], st.truncated);
    let ciState: string;
    let reason: string | null;
    switch (verdict.kind) {
      case 'none':
        return { kind: 'stay', ciState: s.ciState, detail };
      case 'success':
        ciState = 'success';
        reason = isPassedReason(s.waitReason) ? null : this.#latePassReason(s);
        break;
      case 'failure': {
        const names = verdict.failed.map((c) => c.name);
        ciState = 'failure';
        // 병합을 시도한 커밋의 실패로 넘긴 까닭은 그 꼴을 둔다(실패한 체크 이름만 지금 것으로) — 10분 뒤 「CI 결과가 바뀌었습니다」로 덮이지 않게
        reason = cancelledOnly(verdict.failed)
          ? reasonCancelled(names)
          : isTriedFailedReason(s.waitReason)
            ? reasonTriedFailed(names)
            : reasonCiChanged(names);
        break;
      }
      case 'pending':
        ciState = s.ciState === 'timeout' ? 'timeout' : 'pending';
        reason = ciState === 'timeout' ? null : REASON_CI_RUNNING;
        break;
    }
    const from = s.waitReason;
    if (reason === null || reason === from) {
      return { kind: 'stay', ciState, detail };
    }
    if (!isCiReason(from)) {
      const wasPassing = s.ciState === 'success' || (s.ciState === 'pending' && this.#c.rerunAfterPass.get(s.id) === s.headSha);
      if (verdict.kind === 'failure' && wasPassing) {
        return {
          kind: 'stay',
          ciState,
          detail,
          alert: ciTurnedFailedNote(
            verdict.failed.map((c) => c.name),
            cancelledOnly(verdict.failed),
          ),
        };
      }
      return { kind: 'stay', ciState, detail };
    }
    // 통과로 고쳐 쓰는 것은 늘 알린다(통과가 아닌 까닭으로 불려 온 사람에게 새 소식이다 — 표시가 이미 success 였어도).
    // 실패한 체크의 이름만 바뀐 것은 조용히 고친다 — 실패로 뒤집혔거나 취소 ↔ 진짜 실패가 바뀌었을 때만 다시 알린다
    const notify =
      ciState === 'success' || (ciState === 'failure' && (ciState !== s.ciState || isCancelledReason(from) !== isCancelledReason(reason)));
    return { kind: 'stay', ciState, detail, flip: { reason, notify } };
  }

  /**
   * 병합 대기 중에 같은 head 의 CI 가 통과로 읽혔을 때의 까닭. 리뷰는 다시 돌리지 않으므로, 이 head 를 리뷰했으면 그 판정의 까닭
   * (「CI·리뷰 통과」·「리뷰 지적 n건 — 이미 리뷰한 커밋」 …)을, 리뷰한 적이 없으면 그렇다고 적은 「CI 통과(늦게 끝남) — 리뷰 안 함」을 쓴다.
   */
  /** 충돌(DIRTY): 봇이 기준 브랜치를 합칠 수 있으면 합치기(3.9.0), 아니면(자동화 꺼짐·상한·병합을 시도한 head) 사람에게. */
  #dirty(s: IssueSession, ciState: string, detail: CiDetail | null): PrOutcome {
    const refusal = this.#c.sync.refusal(s, 'dirty');
    return refusal === null ? { kind: 'sync', ciState, detail } : { kind: 'wait', reason: refusal, ciState, detail };
  }

  #latePassReason(s: IssueSession): string {
    return this.#c.policy.reviewedReason(s, false) ?? REASON_CI_PASSED;
  }

  /**
   * PR 은 읽혔는데 체크만 읽지 못한 응답(`checksError` — GraphQL 의 부분 오류: 토큰이 체크를 못 읽는 경우 등). 병합·닫힘·head 는 앞에서
   * 이미 봤다. 이 응답의 체크(비어 있다)로는 통과·실패·「체크 없음」을 판정하지 않고 CI 기록도 건드리지 않는다. CI 확인 중이면 기다리다가
   * 10분(`NO_RUN_MS`) 넘게 이어지면 사람에게, 병합 대기면 그대로 둔다. 충돌(DIRTY)은 체크와 무관하게 읽히니 그대로 넘긴다.
   */
  #checksUnreadable(s: IssueSession, st: PullStatus, message: string): PrOutcome {
    const msg = abbreviate(message, 200);
    const now = this.#c.now();
    const seen = this.#c.checksUnreadableSince.get(s.id);
    const first = seen === undefined || seen.head !== s.headSha;
    const since = first ? now : seen.since;
    if (first) {
      this.#c.checksUnreadableSince.set(s.id, { head: s.headSha, since });
      this.#c.d.events.emit(s.id, ERROR, `CI 결과(체크)를 읽지 못함 — 이 응답으로는 판정하지 않습니다(다음 확인에서 다시): ${msg}`);
    }
    if (s.state !== CI_WAIT) {
      return { kind: 'stay', ciState: s.ciState, detail: null };
    }
    if (st.mergeStateStatus === 'DIRTY') {
      return this.#dirty(s, s.ciState ?? 'pending', null);
    }
    return now - since > NO_RUN_MS
      ? { kind: 'wait', reason: reasonChecksUnreadable(msg), ciState: s.ciState ?? 'pending', detail: null }
      : { kind: 'stay', ciState: s.ciState ?? 'pending', detail: null };
  }

  /**
   * 이 응답의 체크로 만든 CI 기록. 같은 head 의 앞 기록에서 CI 유무·로컬 검사·실패 로그를 물려받는다(다른 head 면 비운다).
   * GitHub 이 mergeState 를 잠깐 UNKNOWN 으로 주면(기준 브랜치에 푸시가 있은 직후) 같은 head 의 앞 값을 둔다 — 그것만으로 다시 쓰지 않게(N9).
   */
  #baseDetail(st: PullStatus, prev: CiDetail | null): CiDetail {
    const same = prev !== null && prev.headSha === st.headRefOid ? prev : null;
    return {
      headSha: st.headRefOid,
      mergeState: same !== null && st.mergeStateStatus === 'UNKNOWN' ? same.mergeState : st.mergeStateStatus,
      presence: same?.presence ?? null,
      checks: toCheckViews(st.checks),
      local: same?.local ?? null,
      failure: same?.failure ?? null,
    };
  }

  /** rollup 판정(§2-2). `base` 는 이 head 의 기록(`#baseDetail`) — head 가 세션의 head 와 같을 때만 불린다. */
  async #judgeCi(s: IssueSession, st: PullStatus, base: CiDetail): Promise<PrOutcome> {
    // 확인이 실패했으면(null) 이번 판정만 「CI 있음」으로 보고 기록하지 않는다 — 다음 확인이 다시 묻는다(한 번의 502 가 그 head 내내 굳지 않게)
    const known = base.presence ?? (await this.#c.policy.ciPresence(s));
    const presence = known ?? PRESENCE_UNKNOWN;
    const detail: CiDetail = { ...base, presence: known, failure: null };
    const verdict = rollupVerdict(st.checks, presence.kind === 'required' ? presence.names : [], st.truncated);
    const elapsed = this.#c.now() - (s.ciSince?.getTime() ?? this.#c.now());
    switch (verdict.kind) {
      case 'failure': {
        const names = verdict.failed.map((c) => c.name);
        if (cancelledOnly(verdict.failed)) {
          // 취소·낡음뿐이면 고칠 코드가 없다(동시 실행 취소·사람이 멈춤) — 수정 회차를 쓰지 않고 사람에게
          return { kind: 'wait', reason: reasonCancelled(names), ciState: 'failure', detail };
        }
        // 칸을 기다리는 동안(1분마다) 같은 head·같은 실패 체크면 앞에서 받은 로그를 그대로 쓴다 — 로그를 다시 받지 않는다
        const kept = base.failure !== null && base.failure.names.join('\n') === names.join('\n') ? base.failure : null;
        return this.#onFailure(s, { ...detail, failure: kept ?? (await this.#c.policy.failureInfo(s, verdict.failed)) }, 'failure');
      }
      case 'success':
        return this.#onPass(s, detail, 'success');
      case 'pending': {
        const min = this.#c.d.automation.ciTimeoutMin();
        return elapsed > min * 60_000
          ? { kind: 'wait', reason: reasonTimeout(min), ciState: 'timeout', detail }
          : { kind: 'stay', ciState: 'pending', detail };
      }
      case 'none':
        if (presence.kind !== 'none') {
          // CI 가 있는데 체크가 아직 없다 — 10분 기다린다
          return elapsed > NO_RUN_MS
            ? { kind: 'wait', reason: REASON_NO_RUN, ciState: 'no_run', detail }
            : { kind: 'stay', ciState: 'pending', detail };
        }
        if (detail.local !== null) {
          // 이 head 로 이미 돌렸다(`#baseDetail` 은 같은 head 의 결과만 물려준다) — 다시 돌리지 않는다(실패한 채 칸을 기다리는 세션)
          return detail.local.ok ? this.#onPass(s, detail, 'local_success') : this.#onFailure(s, detail, 'local_failure');
        }
        return elapsed < NO_CI_GRACE_MS ? { kind: 'stay', ciState: 'pending', detail } : this.#noChecks(s, detail);
    }
  }

  /**
   * CI 도 다른 CI 설정 파일도 없을 때(2분 유예 뒤, §2-3): 명시한 검사 명령 하나를 PR head 에 기준 브랜치를 합친 임시 작업트리에서 돌린다.
   * 명령이 없으면 사람에게. 명령은 한 번에 하나(N7) — 줄을 기다리는 동안 이 세션의 확인 표시(`#checking`)는 그대로라 같은 세션의 확인이 겹치지 않는다.
   */
  async #noChecks(s: IssueSession, detail: CiDetail): Promise<PrOutcome> {
    const command = this.#c.d.verifier.configuredCommand(s.projectPath);
    if (command === null) {
      return { kind: 'wait', reason: REASON_NO_CHECKS, ciState: 'none', detail };
    }
    return new Promise<PrOutcome>((resolve, reject) => {
      this.#c.queue.submitSerial(LOCAL_CHECK_LINE, async () => {
        try {
          resolve(await this.#localCheck(s, detail, command));
        } catch (e) {
          reject(e);
        }
      });
    });
  }

  /**
   * 로컬 검사 한 번: 작업트리 → 기준 브랜치 받기(N6) → 충돌 확인 → 임시 작업트리 → 명령 → 지우기.
   * 작업트리·임시 작업트리를 만들지 못하면 예외 — `judgeFailed` 가 한 번 남기고 사람에게 넘긴다(I4). 줄을 기다리거나 명령이 도는 사이
   * 중단·새 푸시가 들어오면(DB 의 상태·head) 명령을 죽이고 결과 없이 물러난다.
   */
  async #localCheck(s: IssueSession, detail: CiDetail, command: string): Promise<PrOutcome> {
    const { git, verifier, events, sessions } = this.#c.d;
    const head = s.headSha;
    // #abort 는 중단 표시를 일찍 지우므로 표시가 아니라 DB 의 상태를 본다
    const stale = (): boolean => {
      const cur = sessions.find(s.id);
      return cur === null || cur.state !== CI_WAIT || cur.headSha !== head;
    };
    if (stale()) {
      throw new SessionLeftPrStage();
    }
    const base = prBaseOf(s);
    const dir = await this.#c.policy.prWorktree(s);
    await this.#c.policy.fetchBase(dir, base);
    if ((await git.mergeTreeConflicts(dir, base)) === true) {
      return this.#dirty(s, 'none', detail); // 명령을 돌리지 않는다. null(옛 git)이면 임시 작업트리로 본다
    }
    const tree = await git.checkTree(dir, base);
    try {
      if (tree.conflicted) {
        return this.#dirty(s, 'none', detail);
      }
      events.emit(s.id, INFO, `CI 없음 — 검사 명령으로 확인합니다: ${command}`);
      const c = await verifier.runCommand(tree.dir, s.projectPath, stale);
      if (stale()) {
        throw new SessionLeftPrStage(); // 죽인 명령의 결과는 남기지 않는다
      }
      if (c === null) {
        return { kind: 'wait', reason: REASON_NO_CHECKS, ciState: 'none', detail };
      }
      if (c.skipped) {
        // 셸을 띄우지 못해 명령이 시작조차 못 했다 — 실패로 읽으면 돌지도 않은 명령을 고치라며 수정 회차를 쓴다
        events.emit(s.id, ERROR, `검사 명령을 실행하지 못함 — 병합 대기로: ${abbreviate(c.output, 200)}`, c.output);
        return { kind: 'wait', reason: reasonLocalNotRun(c.output), ciState: 'none', detail };
      }
      const local = { command, ok: c.ok, output: tailLines(c.output, LOG_TAIL_LINES), elapsedMs: c.elapsedMs };
      const withLocal: CiDetail = { ...detail, local };
      events.emit(s.id, INFO, `검사 명령 ${local.ok ? '통과' : '실패'} (${Math.round(c.elapsedMs / 1000)}s)`, local.output);
      return local.ok ? this.#onPass(s, withLocal, 'local_success') : this.#onFailure(s, withLocal, 'local_failure');
    } finally {
      await tree.dispose().catch((e: unknown) => log.warn(`임시 검사 작업트리 지우기 실패 ${sessionRef(s)}: ${errorText(e)}`));
    }
  }

  /** CI(또는 로컬 검사) 실패의 행선지: 자동화 꺼짐·병합을 시도한 커밋·상한이면 사람에게, 아니면 수정 차례. */
  #onFailure(s: IssueSession, detail: CiDetail, ciState: 'failure' | 'local_failure'): PrOutcome {
    if (!this.#c.host.prAutomationOn()) {
      return { kind: 'wait', reason: REASON_AUTOMATION_OFF, ciState, detail };
    }
    if (this.#c.policy.mergeTried(s)) {
      return { kind: 'wait', reason: reasonTriedFailed(detail.failure?.names ?? [], ciState === 'local_failure'), ciState, detail };
    }
    const max = this.#c.d.automation.ciFixMax();
    if (s.ciFixRounds >= max) {
      return { kind: 'wait', reason: reasonFixMax(max), ciState, detail };
    }
    return { kind: 'fix', ciState, detail };
  }

  /** CI(또는 검사 명령) 통과의 행선지: 리뷰하지 않을 까닭이 있으면 사람에게, 아니면 리뷰 차례(통과 상태로 CI_WAIT 에 머문다). */
  #onPass(s: IssueSession, detail: CiDetail, ciState: 'success' | 'local_success'): PrOutcome {
    const settled = this.#c.policy.passWithoutReview(s, ciState);
    return settled !== null ? { kind: 'wait', reason: settled, ciState, detail } : { kind: 'review', ciState, detail };
  }

  /**
   * 판정이 예외로 끝났다(I4): 활동 로그에 한 번 남기고, CI_WAIT 면 사람에게 넘긴다 — 같은 오류로 1분마다 CI_WAIT 에 머물지 않게.
   * 기준 브랜치 받기 실패(N6)만은 이번 판정을 건너뛰고 다음 확인에서 다시 하되, CI 상한을 넘게 이어지면 사람에게.
   */
  judgeFailed(s: IssueSession, e: unknown): PrOutcome {
    const fetch = e instanceof BaseFetchFailed;
    const msg = abbreviate(messageOf(e), 200);
    if (this.#c.lastJudgeError.get(s.id) !== msg) {
      this.#c.lastJudgeError.set(s.id, msg);
      this.#c.d.events.emit(
        s.id,
        ERROR,
        fetch ? `기준 브랜치를 받지 못해 이번 판정을 건너뜀(다음 확인에서 다시): ${msg}` : `PR 확인 중 오류: ${msg}`,
        errorText(e),
      );
    }
    const stay: PrOutcome = { kind: 'stay', ciState: s.ciState, detail: null };
    if (s.state !== CI_WAIT) {
      return stay;
    }
    if (fetch && this.#c.now() - (s.ciSince?.getTime() ?? this.#c.now()) <= this.#c.d.automation.ciTimeoutMin() * 60_000) {
      return stay;
    }
    return { kind: 'wait', reason: reasonCheckError(msg), ciState: s.ciState ?? 'pending', detail: null };
  }
}
