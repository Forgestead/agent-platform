import type { CiDetail } from '../api/agent.ts';
import type { PullStatus } from './ci.ts';
import { ERROR, INFO, REMOTE } from './event-bus.ts';
import type { PrContext } from './pr-context.ts';
import { messageOf, PFX, type PrOutcome, pushedOf, SessionLeftPrStage } from './pr-shared.ts';
import { CI_WAIT, type IssueSession, MERGE_WAIT, MERGING, PR_FIXING, PR_POLL_STATES, PR_REVIEWING, sessionRef } from './session.ts';
import { abbreviate, reasonBotHeadMoved, reasonForeign, reasonReadFailed, shortSha } from './texts.ts';

/** 병합 대기는 사람을 기다리므로 GitHub 을 10분마다만 읽는다(병합·닫힘·다른 커밋·체크 갱신을 알아채려고). */
const MERGE_WAIT_CHECK_MS = 10 * 60_000;

/** PR 확인(1분 주기): GitHub 을 읽어 판정(`PrJudge`)하고 그 결과를 쓴다. */
export class PrCheck {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /** 새 head 로 CI_WAIT 에 들어간다: head·푸시 목록·CI 기록을 그 head 기준으로 처음부터. */
  toCiWait(s: IssueSession, sha: string): void {
    s.headSha = sha;
    if (!pushedOf(s).includes(sha)) {
      s.pushedShas = JSON.stringify([...pushedOf(s), sha]); // 뒤따르는 커밋은 푸시 전에 적었다(C7)
    }
    s.ciState = 'pending';
    s.ciSince = new Date(this.#c.now());
    s.ciDetail = null;
    s.waitReason = null;
    this.#c.host.transition(s, CI_WAIT);
  }

  /**
   * 1분 주기: PR 단계 세션마다 GitHub 를 읽어 판정한다. 읽기·판정은 칸 없는 작업(`submit`)으로 돌고 세션을 바쁨으로 잠그지 않는다 —
   * 사람의 답이 막히지 않는다. 앞 확인이 안 끝난 세션은 건너뛴다. MERGE_WAIT 는 사람을 기다리므로 10분마다만.
   */
  checkPrs(): void {
    if (!this.#c.config.enabled) {
      return;
    }
    const now = this.#c.now();
    for (const s of this.#c.d.sessions.findInStates(PR_POLL_STATES)) {
      if (s.prNumber === null || this.#c.checking.has(s.id)) {
        continue;
      }
      if (s.state === MERGE_WAIT && now - (this.#c.lastPrCheck.get(s.id) ?? 0) < MERGE_WAIT_CHECK_MS) {
        continue;
      }
      const id = s.id;
      this.#c.checking.add(id); // 넣는 순간 표시한다 — 같은 틱의 두 번째 호출이 겹치지 않게
      this.#c.queue.submit(async () => {
        try {
          await this.#checkPr(id);
        } finally {
          this.#c.checking.delete(id);
        }
      });
    }
  }

  async #checkPr(id: number): Promise<void> {
    const { sessions, github, events } = this.#c.d;
    const s = sessions.find(id);
    if (s === null || !PR_POLL_STATES.includes(s.state) || s.prNumber === null) {
      return;
    }
    this.#c.lastPrCheck.set(id, this.#c.now());
    let st: PullStatus;
    try {
      st = await github.pullStatus(s.projectPath, s.prNumber);
      this.#c.lastReadError.delete(id);
      this.#c.readFailingSince.delete(id);
      this.#c.readFailTold.delete(id);
    } catch (e) {
      // GitHub 를 못 읽었다 — 세션은 그대로 두고 다음 확인에서 다시(같은 오류는 한 번만 남긴다)
      const msg = abbreviate(messageOf(e), 200);
      if (this.#c.lastReadError.get(id) !== msg) {
        this.#c.lastReadError.set(id, msg);
        events.emit(id, ERROR, `PR 상태 읽기 실패(다음 확인에서 다시): ${msg}`);
      }
      this.#readKeepsFailing(s, msg);
      return;
    }
    let outcome: PrOutcome;
    try {
      outcome = await this.#c.judge.evaluate(s, st);
      this.#c.lastJudgeError.delete(id);
    } catch (e) {
      if (e instanceof SessionLeftPrStage) {
        return; // 확인하는 사이 끝났다 — 남길 것이 없다
      }
      outcome = this.#c.judge.judgeFailed(s, e);
    }
    this.#apply(id, s.state, s.headSha, outcome);
  }

  /**
   * PR 상태 읽기가 CI 상한(`ciTimeoutMin`) 넘게 계속 실패한다(토큰 만료·회수, 저장소 이름 바뀜 …): 읽지 못하는 동안은 CI 상한도
   * 병합·닫힘도 볼 수 없으니 조용히 두지 않는다. CI 확인 중이면 병합 대기로 넘기고, 병합 대기면 상태는 두고 한 번 알린다(알림함·메신저).
   * PR 수정 중이면 그 수정이 끝난 뒤의 확인이 본다. 실패가 이어지는 동안 한 번만.
   */
  #readKeepsFailing(s: IssueSession, msg: string): void {
    const { sessions, events, notifier, automation } = this.#c.d;
    const id = s.id;
    const now = this.#c.now();
    const since = this.#c.readFailingSince.get(id) ?? now;
    this.#c.readFailingSince.set(id, since);
    const min = automation.ciTimeoutMin();
    if (now - since <= min * 60_000 || this.#c.readFailTold.has(id)) {
      return;
    }
    const cur = sessions.find(id); // 읽는 사이 바뀌었을 수 있다
    if (cur === null || cur.state !== s.state || cur.headSha !== s.headSha) {
      return;
    }
    if (cur.state === CI_WAIT) {
      this.#c.readFailTold.add(id);
      this.#apply(id, s.state, s.headSha, { kind: 'wait', reason: reasonReadFailed(msg), ciState: cur.ciState ?? 'pending', detail: null });
    } else if (cur.state === MERGE_WAIT) {
      this.#c.readFailTold.add(id);
      events.emit(id, ERROR, `PR 상태를 ${min}분 넘게 읽지 못함 — 사람에게 알림: ${msg}`);
      notifier.sendSelf(
        `${PFX}⚠️ PR 상태를 읽지 못함 ${sessionRef(cur)} — ${min}분 넘게 GitHub 에서 읽지 못했습니다: ${msg}\n` +
          '그동안 GitHub 에서의 병합·닫힘·새 커밋을 알아채지 못합니다. 토큰과 저장소를 확인해 주세요(읽히면 저절로 이어 갑니다).',
      );
    }
  }

  /** 판정을 쓴다 — await 없는 한 구간. 확인하는 사이 상태·head 가 바뀌었으면 버린다. */
  #apply(id: number, expectState: string, expectHead: string | null, o: PrOutcome): void {
    const { sessions, events } = this.#c.d;
    const s = sessions.find(id);
    if (s === null || s.state !== expectState || s.headSha !== expectHead) {
      events.emit(id, INFO, `PR 확인 결과 버림 — 확인하는 사이 상태가 바뀜(${expectState} → ${s?.state ?? '없음'})`);
      return;
    }
    switch (o.kind) {
      case 'ended':
        this.#c.wait.githubEnded(s, o);
        return;
      case 'foreign':
        events.emit(id, REMOTE, `다른 커밋이 PR 에 들어옴: ${shortSha(o.head)}`);
        if (s.state === PR_REVIEWING) {
          this.#c.review.killReview(id, '다른 커밋이 들어와'); // 앞 head 의 리뷰는 버린다 — `prReview` 가 상태를 보고 물러난다
        }
        s.headSha = o.head; // 푸시 목록(pushed_shas)에는 넣지 않는다 — 봇이 올린 것만 적는다
        s.ciState = null;
        s.ciSince = new Date(this.#c.now());
        this.#setDetail(s, o.detail);
        if (s.state === MERGE_WAIT) {
          // 같은 상태로 다시 — 대기 세대를 올려 앞 버튼(앞 SHA)을 무효로 하고 새 head 로 다시 알린다. 새로 묻는 것이니 기다린 시간도 새로(N9)
          s.waitReason = reasonForeign(o.head);
          s.mergeWaitSince = new Date(this.#c.now());
          this.#c.host.transition(s, MERGE_WAIT);
          this.#c.wait.announceMergeWait(s);
        } else {
          this.#c.wait.toMergeWait(s, reasonForeign(o.head));
        }
        return;
      case 'botHead':
        events.emit(id, REMOTE, `봇이 올린 커밋 ${shortSha(o.head)} 이(가) PR head — head 를 옮기고 CI 를 처음부터 봅니다`);
        this.#c.rerunAfterPass.delete(id);
        s.headSha = o.head;
        s.ciState = 'pending';
        s.ciSince = new Date(this.#c.now());
        if (s.state === MERGE_WAIT) {
          // CI_WAIT 로 돌아가지 않는다(사람이 불려 와 있다) — 같은 상태로 다시 들어가 대기 세대를 올려 앞 head 의 버튼을 무효로 하고
          // 새 head 로 다시 알린다. 까닭은 CI 까닭이라 다음 확인이 이 head 의 체크로 고쳐 쓴다
          this.#setDetail(s, o.detail);
          s.waitReason = reasonBotHeadMoved(o.head);
          s.mergeWaitSince = new Date(this.#c.now());
          this.#c.host.transition(s, MERGE_WAIT);
          this.#c.wait.announceMergeWait(s);
        } else {
          s.ciDetail = null; // `toCiWait` 와 같다 — 다음 확인이 이 head 의 CI 를 처음부터
          s.waitReason = null;
          sessions.update(s);
        }
        return;
      case 'wait':
        s.ciState = o.ciState;
        if (o.detail !== null) {
          this.#setDetail(s, o.detail);
        }
        this.#c.wait.toMergeWait(s, o.reason);
        return;
      case 'fix': {
        const changed = s.ciState !== o.ciState;
        s.ciState = o.ciState;
        if (this.#setDetail(s, o.detail) || changed) {
          sessions.update(s);
        }
        if (changed) {
          events.emit(id, INFO, `CI 실패(${(o.detail.failure?.names ?? []).join(', ') || '검사 명령'}) — 수정 차례를 기다립니다`);
        }
        this.#c.host.startNextIfIdle();
        return;
      }
      case 'sync': {
        // 충돌: 칸이 있으면 바로 기준 브랜치 합치기로(PR_FIXING). 없으면 그대로 두고 다음 확인에서 다시 본다(바뀐 것만 쓴다)
        const changed = s.ciState !== o.ciState;
        s.ciState = o.ciState;
        const detailChanged = o.detail !== null && this.#setDetail(s, o.detail);
        if (!this.#c.host.canStartAgent()) {
          if (detailChanged || changed) {
            sessions.update(s);
          }
          return;
        }
        events.emit(id, INFO, '충돌 — 기준 브랜치를 합쳐 풉니다');
        this.#c.sync.start(s, 'dirty');
        return;
      }
      case 'review': {
        // `fix` 와 같은 틀: 통과 상태로 CI_WAIT 에 머물고(바뀐 것이 있을 때만 쓴다) 칸이 나면 `#startNextIfIdle` 이 리뷰로 집는다
        const changed = s.ciState !== o.ciState;
        s.ciState = o.ciState;
        if (this.#setDetail(s, o.detail) || changed) {
          sessions.update(s);
        }
        if (changed) {
          events.emit(id, INFO, `${o.ciState === 'local_success' ? '검사 명령' : 'CI'} 통과 — 리뷰 차례를 기다립니다`);
        }
        this.#c.host.startNextIfIdle();
        return;
      }
      case 'stay': {
        const was = s.ciState;
        const changed = o.ciState !== was;
        s.ciState = o.ciState;
        if (s.state === MERGE_WAIT && was === 'success' && o.ciState === 'pending') {
          this.#c.rerunAfterPass.set(id, s.headSha); // 통과였던 CI 가 다시 돈다 — 실패로 끝나면 통과 → 실패로 본다(`#mergeWaitCi`)
        } else if (o.ciState !== 'pending') {
          this.#c.rerunAfterPass.delete(id);
        }
        const detailChanged = o.detail !== null && this.#setDetail(s, o.detail);
        if (o.flip !== undefined && s.state === MERGE_WAIT) {
          events.emit(id, REMOTE, `병합 대기 중 CI 결과가 바뀜: ${s.waitReason ?? ''} → ${o.flip.reason}`);
          s.waitReason = o.flip.reason;
          if (o.flip.notify) {
            // 같은 상태로 다시 — 대기 세대를 올려 앞 판정(「CI 통과」)을 보고 누른 버튼·확인 카드를 무효로 하고 바뀐 결과로 다시 알린다.
            // 기다린 시간(merge_wait_since)은 그대로 둔다. 뒤집힐 때 한 번만 온다(같은 결과면 `#mergeWaitCi` 가 flip 을 주지 않는다)
            this.#c.host.transition(s, MERGE_WAIT);
            this.#c.wait.announceMergeWait(s);
          } else {
            sessions.update(s);
          }
          return;
        }
        if (o.alert !== undefined && s.state === MERGE_WAIT) {
          // 까닭은 그대로 — 같은 상태로 다시 들어가 대기 세대를 올리고(앞 알림의 버튼·확인 카드 무효) 실패를 둘째 줄에 실어 한 번 알린다.
          // 기다린 시간(merge_wait_since)은 그대로. 표시가 실패로 바뀌었으니 다음 확인은 `alert` 를 주지 않는다(뒤집힐 때 한 번)
          events.emit(
            id,
            REMOTE,
            `병합 대기 중 CI 가 실패로 바뀜(${was ?? '없음'} → ${o.ciState ?? '없음'}) — 까닭은 그대로 두고 다시 알림: ${s.waitReason ?? ''}`,
          );
          this.#c.host.transition(s, MERGE_WAIT);
          this.#c.wait.announceMergeWait(s, o.alert);
          return;
        }
        if (changed && s.state === MERGE_WAIT) {
          events.emit(id, INFO, `병합 대기의 CI 표시를 지금 체크로 고침: ${was ?? '없음'} → ${o.ciState ?? '없음'}`);
        }
        if (detailChanged || changed) {
          sessions.update(s); // 바뀌었을 때만 쓴다 — updated_at 이 1분마다 바뀌지 않게
        }
        return;
      }
    }
  }

  /** ci_detail 을 글로 비교해 바뀌었으면 넣고 true(저장은 부르는 쪽이). */
  #setDetail(s: IssueSession, detail: CiDetail): boolean {
    const text = JSON.stringify(detail);
    if (text === s.ciDetail) {
      return false;
    }
    s.ciDetail = text;
    return true;
  }

  /** 끝난 세션의 PR 확인 기록(메모리)을 지운다. */
  forgetPrChecks(id: number): void {
    this.#c.lastPrCheck.delete(id);
    this.#c.lastReadError.delete(id);
    this.#c.lastJudgeError.delete(id);
    this.#c.lastPresenceError.delete(id);
    this.#c.readFailingSince.delete(id);
    this.#c.readFailTold.delete(id);
    this.#c.checksUnreadableSince.delete(id);
    this.#c.mergeStateUnknownSince.delete(id);
    this.#c.rerunAfterPass.delete(id);
  }
}
