import { errorText } from '../ops/alerts.ts';
import { ERROR, GIT, INFO, REMOTE } from './event-bus.ts';
import type { PrContext } from './pr-context.ts';
import { messageOf, PFX, prBaseOf, pushedOf } from './pr-shared.ts';
import { type IssueSession, PR_FIXING, sessionRef } from './session.ts';
import {
  abbreviate,
  REASON_AUTOMATION_OFF,
  REASON_CHECKS_FAILED,
  REASON_DIRTY,
  reasonConflictLeft,
  reasonConflictRebuttal,
  reasonForeign,
  reasonMergeBaseFailed,
  reasonSyncFailed,
  reasonSyncMax,
  reasonSyncPushFailed,
  reasonWorktree,
  rebuttalOf,
  shortSha,
} from './texts.ts';

/** 기준 브랜치 합치기의 까닭: 뒤처짐(관문의 BEHIND) · 충돌(DIRTY). */
export type SyncWhy = 'behind' | 'dirty';

/**
 * 기준 브랜치 합치기(PR_FIXING, 3.9.0): PR 작업트리에서 `merge --no-ff origin/<기준>` 을 하고 병합 커밋을 같은 브랜치에 올린다.
 * GitHub 의 update-branch API·rebase·강제 푸시는 쓰지 않는다. 충돌이면 같은 수정 세션이 표시를 풀고, 표시가 남으면 합치기 상태를
 * 작업트리에 둔 채 사람에게 넘긴다. 올린 뒤에는 새 head 로 CI 부터 다시 본다(리뷰는 patch-id 가 같으면 앞 결과를 쓴다).
 * 회차(`sync_rounds`)는 뒤처짐과 충돌을 함께 세고 상한은 `issue_sync_max` 다.
 */
export class PrSync {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /**
   * 합치기를 해도 되는가 — 안 되면 사람에게 넘길 까닭, 되면 null. 판정(충돌)과 관문(뒤처짐), 칸 받기가 함께 본다(await 없음).
   * 사람이 병합을 시도한 head 에는 봇 커밋을 더하지 않는다(`mergeTried`).
   */
  refusal(s: IssueSession, why: SyncWhy): string | null {
    if (!this.#c.host.prAutomationOn() || !s.prAutomation) {
      return why === 'dirty' ? REASON_DIRTY : REASON_AUTOMATION_OFF;
    }
    const max = this.#c.d.automation.syncMax();
    if (this.#c.policy.mergeTried(s) || s.syncRounds >= max) {
      return this.#c.policy.mergeTried(s) ? REASON_DIRTY : reasonSyncMax(max, why === 'behind');
    }
    return null;
  }

  /** 회차를 세고 PR_FIXING 으로 옮긴 뒤 합치기를 세션 줄에 넣는다(await 없음). 부르는 쪽이 `refusal` 을 먼저 본다. */
  start(s: IssueSession, why: SyncWhy): void {
    s.syncRounds += 1;
    s.waitReason = null;
    this.#c.host.transition(s, PR_FIXING);
    const id = s.id;
    this.#c.queue.submitFor(id, () => this.prSync(id, why));
  }

  /** 예외를 밖으로 내지 않는다 — 예상하지 못한 예외도 사람에게. 끝나면 중단 표시를 지운다(`prFix` 와 같다). */
  async prSync(id: number, why: SyncWhy): Promise<void> {
    const fix = this.#c.fix;
    try {
      await this.#steps(id, why);
    } catch (e) {
      if (fix.stillFixing(id) !== null) {
        this.#c.d.events.emit(id, ERROR, `기준 브랜치 합치기 중 오류: ${abbreviate(messageOf(e), 300)}`, errorText(e));
        fix.toWait(id, reasonMergeBaseFailed(messageOf(e)));
      }
    } finally {
      this.#c.abortRequested.delete(id);
    }
  }

  async #steps(id: number, why: SyncWhy): Promise<void> {
    const { events, notifier, git, sessions, automation } = this.#c.d;
    const fix = this.#c.fix;
    let s = fix.stillFixing(id);
    if (s === null) {
      events.emit(id, INFO, `줄 서 있던 기준 브랜치 합치기 버림 — 세션이 ${sessions.find(id)?.state ?? '없음'}`);
      return;
    }
    const round = s.syncRounds;
    const max = automation.syncMax();
    const base = prBaseOf(s);
    notifier.sendSelf(
      `${PFX}기준 브랜치 합치기 시작 ${sessionRef(s)} (${round}/${max}회차)\n` +
        (why === 'behind'
          ? `${base} 보다 뒤처짐 — 봇이 합쳐 올리고 CI 를 다시 봅니다.`
          : `${base} 와 충돌 — 봇이 합치고 같은 수정 세션이 충돌을 풉니다.`),
    );
    if (s.branchName === null || base === '') {
      fix.toWait(id, reasonWorktree('PR 브랜치나 기준 브랜치 이름이 없습니다'));
      return;
    }
    const branch = s.branchName;

    // 1) 작업트리 → 원격과 ff 로 맞춤 → 남의 커밋 확인(CI 수정과 같은 규칙)
    let dir: string;
    try {
      dir = await this.#c.policy.prWorktree(s);
    } catch (e) {
      if (fix.stillFixing(id) !== null) {
        events.emit(id, ERROR, `작업트리 준비 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
        fix.toWait(id, reasonWorktree(messageOf(e)));
      }
      return;
    }
    if (fix.stillFixing(id) === null) {
      return;
    }
    const synced = await git.syncToRemote(dir, branch, false).catch(() => null);
    if (synced === null || synced.result !== 'ff') {
      if (fix.stillFixing(id) !== null) {
        events.emit(id, ERROR, `원격 ${branch} 와 맞추지 못함 — 합치지 않음`);
        fix.toWait(id, reasonSyncFailed(synced?.local ?? []));
      }
      return;
    }
    const head = await git.headSha(dir);
    s = fix.stillFixing(id);
    if (s === null) {
      return;
    }
    if (head !== '' && head !== s.headSha && !pushedOf(s).includes(head)) {
      events.emit(id, REMOTE, `다른 커밋이 PR 에 들어옴: ${shortSha(head)} — 합치지 않고 병합 대기로`);
      s.headSha = head;
      s.ciState = null;
      this.#c.wait.toMergeWait(s, reasonForeign(head));
      return;
    }

    // 2) 기준 브랜치를 받아 합친다 — 충돌이면 표시를 남긴 채 둔다
    await this.#c.policy.fetchBase(dir, base);
    s = fix.stillFixing(id);
    if (s === null) {
      return;
    }
    const message = `merge: ${base} 을 합침 (#${s.issueNumber})`;
    const merged = await git.mergeBaseInto(dir, base, message, true);
    if (fix.stillFixing(id) === null) {
      await git.abortMerge(dir).catch(() => undefined); // 중단·끝맺음이 상태를 가져갔다 — 합치기를 물려 둔다
      return;
    }
    let sha: string;
    if (merged.kind === 'upToDate') {
      // GitHub 은 뒤처짐·충돌로 보는데 받은 기준 브랜치는 이미 들어 있다(GitHub 의 늦은 반영 등) — 헛돌지 않게 사람에게
      events.emit(id, GIT, `origin/${base} 이(가) 이미 들어 있음 — 합칠 것 없음`);
      fix.toWait(
        id,
        reasonMergeBaseFailed(`origin/${base} 이(가) 이미 들어 있는데 GitHub 은 ${why === 'behind' ? '뒤처짐' : '충돌'}으로 봅니다`),
      );
      return;
    }
    if (merged.kind === 'merged') {
      events.emit(id, GIT, `origin/${base} 을(를) 합침 — 충돌 없음 (${shortSha(merged.sha)})`);
      sha = merged.sha;
    } else {
      const resolved = await this.#resolve(id, dir, merged.paths, round, max, message);
      if (resolved === null) {
        return;
      }
      sha = resolved;
    }

    // 3) C7(가): 봇의 SHA 를 먼저 적고 푸시. 실패하면 병합 커밋째 버린다(풀면 기준 브랜치의 변경이 안 올린 변경으로 남는다)
    const recorded = fix.stillFixing(id);
    if (recorded === null) {
      events.emit(id, INFO, `병합 커밋 ${shortSha(sha)} 은(는) 만들었지만 그 사이 중단·종료 — 올리지 않음`);
      return;
    }
    recorded.pushedShas = JSON.stringify([...pushedOf(recorded), sha]);
    sessions.update(recorded);
    try {
      await git.pushFollowUp(dir, branch, 'hard');
    } catch (e) {
      events.emit(id, ERROR, `푸시 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      fix.toWait(id, reasonSyncPushFailed(messageOf(e)));
      return;
    }
    const live = fix.stillFixing(id);
    if (live === null) {
      events.emit(id, REMOTE, `PR 에 병합 커밋 더함 ${shortSha(sha)} (그 사이 중단·종료 — 상태는 바꾸지 않음)`);
      return;
    }
    events.emit(id, REMOTE, `PR 에 병합 커밋 더함 ${shortSha(sha)} → origin/${branch}`);
    this.#c.check.toCiWait(live, sha);
    notifier.sendSelf(
      `${PFX}기준 브랜치 합침 푸시 ${sessionRef(live)} (${round}회차) — head ${shortSha(sha)}\nPR: ${live.prUrl ?? ''}\nCI 를 다시 지켜봅니다.`,
    );
    this.#c.host.startNextIfIdle();
  }

  /**
   * 충돌 해결: 같은 수정 세션이 표시를 풀고 → 표시 확인 → 봇 검사 → 병합 커밋. 커밋한 SHA, 멈췄거나 사람에게 넘겼으면 null.
   * 표시가 남거나 세션이 풀지 못하면 합치기 상태를 작업트리에 둔다 — 사람이 「피드백: 이어서 진행」으로 잇거나 GitHub 에서 푼다.
   */
  async #resolve(id: number, dir: string, paths: readonly string[], round: number, max: number, message: string): Promise<string | null> {
    const { events, git, prompts, verifier } = this.#c.d;
    const fix = this.#c.fix;
    events.emit(id, GIT, `기준 브랜치와 충돌: ${paths.slice(0, 10).join(', ')}${paths.length > 10 ? ` 외 ${paths.length - 10}개` : ''}`);
    const s = fix.stillFixing(id);
    if (s === null) {
      return null;
    }
    // 실행 이름은 「충돌 해결」로 시작한다 — 화면 스테퍼가 CI 단계로 묶는다(화면 계약)
    const r = await this.#c.fixAgent.agentStep(id, `충돌 해결 ${round}회차`, prompts.conflictPrompt(s, paths, round, max));
    if (r === null) {
      return null;
    }
    const left = await git.conflictMarkers(dir, paths);
    if (fix.stillFixing(id) === null) {
      return null;
    }
    if (left.length > 0) {
      const why = rebuttalOf(r.text);
      events.emit(
        id,
        INFO,
        why === null ? `충돌 표시가 남음: ${left.join(', ')}` : `수정 세션이 충돌을 풀지 못함: ${abbreviate(why, 200)}`,
        r.text,
      );
      fix.toWait(id, why !== null && left.length === paths.length ? reasonConflictRebuttal(why) : reasonConflictLeft(left));
      return null;
    }
    if (verifier.enabled()) {
      let checked = await this.#c.fixAgent.checks(id, dir);
      if (checked === null) {
        return null;
      }
      if (!checked.ok) {
        events.emit(id, ERROR, '봇 검사 실패 — 같은 세션에 한 번 더 고치게 합니다', checked.report);
        if ((await this.#c.fixAgent.agentStep(id, 'PR 검사 반영', prompts.prChecksPrompt(checked.report))) === null) {
          return null;
        }
        checked = await this.#c.fixAgent.checks(id, dir);
        if (checked === null) {
          return null;
        }
        if (!checked.ok) {
          fix.toWait(id, REASON_CHECKS_FAILED);
          return null;
        }
      }
    }
    try {
      const sha = await git.commitFollowUp(dir, message);
      events.emit(id, GIT, `충돌을 풀어 병합 커밋 ${shortSha(sha)}`);
      return sha;
    } catch (e) {
      events.emit(id, ERROR, `병합 커밋 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      if (fix.stillFixing(id) !== null) {
        fix.toWait(id, reasonMergeBaseFailed(messageOf(e)));
      }
      return null;
    }
  }
}
