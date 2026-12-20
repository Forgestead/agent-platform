import { isSessionMissing, type RunResult, UsageLimitError } from '../agent/coding-agent.ts';
import { errorText } from '../ops/alerts.ts';
import { ciFailureText, parseCiDetail } from './ci.ts';
import { ERROR, GIT, INFO, REMOTE } from './event-bus.ts';
import type { PrContext } from './pr-context.ts';
import { messageOf, PFX, prBaseOf, type PrFixJob, pushedOf } from './pr-shared.ts';
import { findingsOf } from './review-store.ts';
import { CI_WAIT, type IssueSession, MERGE_WAIT, PR_FIXING, sessionRef } from './session.ts';
import {
  abbreviate,
  leftoverNote,
  REASON_AUTOMATION_OFF,
  REASON_CHECKS_FAILED,
  REASON_LIMIT,
  REASON_NOTHING,
  reasonCommitFailed,
  reasonFixFailed,
  reasonFixMax,
  reasonForeign,
  reasonPushFailed,
  reasonRebuttal,
  reasonRebuttalLeft,
  reasonReviewRebuttal,
  reasonSyncFailed,
  reasonTriedFailed,
  reasonWorktree,
  rebuttalOf,
  shortSha,
} from './texts.ts';
import { allOk, checkStatus, report as checkReport } from './verify.ts';

/** PR 수정 회차 앞뒤의 작업트리 diff 를 견줄 때의 상한(글자) — 잘리면 뒤쪽 변경을 놓치니 넉넉히. */
const ROUND_DIFF_MAX = 50_000_000;

/** PR 수정(PR_FIXING — CI 실패·리뷰 지적·사람 피드백): 같은 수정 세션이 고쳐 PR 에 커밋을 더한다. */
export class PrFix {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /**
   * 칸 하나를 받아 CI 실패 수정을 시작한다. 그 사이 자동화를 껐거나 상한을 낮췄거나 사람이 이 head 의 병합을 시도했으면 사람에게 넘기고 false.
   * 칸 고르기 안에서 불리므로 `toMergeWait` 가 다음 건을 다시 고르지 않게 한다. 회차는 여기서 센다.
   */
  claimPrFix(s: IssueSession): boolean {
    if (!this.#c.host.prAutomationOn()) {
      this.#c.wait.toMergeWait(s, REASON_AUTOMATION_OFF, { next: false });
      return false;
    }
    if (this.#c.policy.mergeTried(s)) {
      // 판정(`#onFailure`)과 같은 규칙을 칸을 받는 자리에서 한 번 더 본다 — 사람이 병합하려던 커밋에 수정 커밋을 더하지 않는다
      const names = parseCiDetail(s.ciDetail)?.failure?.names ?? [];
      this.#c.wait.toMergeWait(s, reasonTriedFailed(names, s.ciState === 'local_failure'), { next: false });
      return false;
    }
    const max = this.#c.d.automation.ciFixMax();
    if (s.ciFixRounds >= max) {
      this.#c.wait.toMergeWait(s, reasonFixMax(max), { next: false });
      return false;
    }
    s.ciFixRounds += 1;
    s.waitReason = null;
    this.#c.host.transition(s, PR_FIXING);
    return true;
  }

  /** PR_FIXING 그대로이고 중단 표시가 없으면 DB 의 최신 세션, 아니면 null — 중단·GitHub 쪽 끝맺음이 상태를 가져갔다. */
  #stillFixing(id: number): IssueSession | null {
    if (this.#c.abortRequested.has(id)) {
      return null;
    }
    const s = this.#c.d.sessions.find(id);
    return s !== null && s.state === PR_FIXING ? s : null;
  }

  /** PR_FIXING 이 그대로일 때만 사람에게(MERGE_WAIT). 실패로 닫지 않는다 — PR 은 살아 있다. */
  #prFixToWait(id: number, reason: string): void {
    const s = this.#stillFixing(id);
    if (s === null) {
      return;
    }
    this.#c.d.events.emit(id, INFO, `PR 수정 멈춤 → 병합 대기: ${abbreviate(reason, 200)}`);
    this.#c.wait.toMergeWait(s, reason);
  }

  /**
   * PR 에 커밋을 더하는 수정(CI 실패·리뷰 지적·사람 피드백): 작업트리 → 원격과 맞춤 → 같은 수정 세션 → 봇 검사 → 커밋·푸시 → 새 head 로 CI_WAIT.
   * 리뷰 지적 수정은 CI 수정과 같은 흐름이고, 끝에 그 리뷰 행에 처리(고침·반박)를 적는다 — 새 head 는 다시 CI → 리뷰를 거친다.
   * 예외를 밖으로 내지 않는다 — 예상하지 못한 예외(git·검사 호출)도 사람에게 넘긴다. 끝나면 중단 표시를 지운다(N5):
   * 중단이면 줄 선 `#abort` 가 상태를 맡고, 남은 표시가 다음 수정·실행을 막지 않게.
   */
  async prFix(id: number, job: PrFixJob): Promise<void> {
    try {
      await this.#prFixSteps(id, job);
    } catch (e) {
      if (this.#stillFixing(id) !== null) {
        this.#c.d.events.emit(id, ERROR, `PR 수정 중 오류: ${abbreviate(messageOf(e), 300)}`, errorText(e));
        this.#prFixToWait(id, reasonFixFailed(messageOf(e)));
      }
    } finally {
      this.#c.abortRequested.delete(id);
    }
  }

  async #prFixSteps(id: number, job: PrFixJob): Promise<void> {
    const { events, notifier, git, refs, prompts, verifier, sessions, reviews, automation } = this.#c.d;
    let s = this.#stillFixing(id);
    if (s === null) {
      // 자리를 기다리는 사이 중단·GitHub 쪽 끝맺음이 상태를 가져갔다 — 줄 서 있던 수정은 버린다(N4)
      const cur = sessions.find(id);
      const why = this.#c.abortRequested.has(id) ? ' (중단 요청)' : '';
      const what = job.kind === 'human' ? '피드백' : job.kind === 'review' ? '리뷰 지적' : 'CI';
      events.emit(id, INFO, `줄 서 있던 ${what} 수정 버림 — 세션이 ${cur?.state ?? '없음'}${why}`);
      return;
    }
    const human = job.kind === 'human';
    // 리뷰 지적 수정: 그 리뷰 행(지적·처리를 적을 자리). 회차·상한은 리뷰 쪽 것을 쓴다(회차는 리뷰가 수정으로 넘길 때 셌다)
    const reviewRow = job.kind === 'review' ? reviews.find(job.reviewId) : null;
    if (job.kind === 'review' && reviewRow === null) {
      this.#prFixToWait(id, reasonFixFailed('리뷰 기록을 찾지 못했습니다'));
      return;
    }
    const round = reviewRow !== null ? s.reviewFixRounds : s.ciFixRounds;
    const max = reviewRow !== null ? automation.reviewFixMax() : automation.ciFixMax();
    const detail = parseCiDetail(s.ciDetail);
    const failed = detail?.failure?.names ?? (detail?.local != null && !detail.local.ok ? [`검사 명령 ${detail.local.command}`] : []);
    const findings = reviewRow === null ? [] : findingsOf(reviewRow);
    const counted = findings.filter((f) => f.inRange && f.severity === 'important').length;
    // 첫 줄에 「실패」·「중단」·「한도」를 넣지 않는다 — 알림함 수준이 오류·경고로 읽힌다
    notifier.sendSelf(
      human
        ? `${PFX}PR 피드백 반영 시작 ${sessionRef(s)} — 같은 수정 세션이 고쳐 PR 에 커밋을 더합니다.`
        : reviewRow !== null
          ? `${PFX}리뷰 지적 반영 시작 ${sessionRef(s)} (${round}/${max}회차)\n지적 ${counted}건 — 같은 수정 세션이 고쳐 PR 에 커밋을 더합니다.`
          : `${PFX}CI 수정 시작 ${sessionRef(s)} (${round}/${max}회차)\n체크: ${failed.join(', ') || '(이름 모름)'} — 같은 수정 세션이 고쳐 PR 에 커밋을 더합니다.`,
    );
    if (s.branchName === null) {
      this.#prFixToWait(id, reasonWorktree('PR 브랜치 이름이 없습니다'));
      return;
    }
    const branch = s.branchName;

    // 1) 작업트리 — 지워졌으면 PR 브랜치에서 다시
    let dir: string;
    try {
      dir = await this.#c.policy.prWorktree(s);
    } catch (e) {
      if (this.#stillFixing(id) !== null) {
        events.emit(id, ERROR, `작업트리 준비 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
        this.#prFixToWait(id, reasonWorktree(messageOf(e)));
      }
      return;
    }

    // 2) 원격과 맞춤
    s = this.#stillFixing(id);
    if (s === null) {
      return;
    }
    let note = '';
    try {
      if (human) {
        // 작업트리가 지금 head 위면 안 올린 변경(앞 회차가 끊긴 것)을 그대로 잇는다. 아니면 다른 커밋을 받아야 하니
        // 원격에 맞추며 버린다 — 버린 목록은 활동 로그와 프롬프트에
        if ((await git.headSha(dir)) !== s.headSha) {
          // 버리기 전에 원격 머리를 본다(N8): 사람이 본 head·봇이 올린 것이 아니면 그 뒤에 또 들어온 커밋이다 — 맞추지 않고 사람에게
          const known = [...(s.headSha === null ? [] : [s.headSha]), ...pushedOf(s)];
          const r = await git.syncToRemote(dir, branch, true, known);
          if (r.result === 'foreign') {
            const cur = this.#stillFixing(id);
            if (cur === null) {
              return;
            }
            events.emit(id, REMOTE, `다른 커밋이 PR 에 또 들어옴: ${shortSha(r.remote)} — 원격에 맞추지 않고 병합 대기로`);
            cur.headSha = r.remote; // 푸시 목록에는 넣지 않는다 — 봇이 올린 것만 적는다
            cur.ciState = null;
            this.#c.wait.toMergeWait(cur, reasonForeign(r.remote));
            return;
          }
          events.emit(
            id,
            GIT,
            `원격 ${branch} 에 맞춤(${r.result})${r.local.length > 0 ? ` — 안 올린 변경을 버림: ${r.local.join(', ')}` : ''}`,
          );
          if (r.local.length > 0) {
            note = `\n\n참고: 작업트리를 원격 ${branch} 에 맞추면서 앞 회차의 안 올린 변경(${r.local.join(', ')})을 버렸습니다. 필요하면 다시 반영하세요.`;
          }
        }
      } else {
        const r = await git.syncToRemote(dir, branch, false);
        if (r.result === 'failed') {
          events.emit(id, ERROR, `원격 ${branch} 와 맞추지 못함 — 안 올린 변경: ${r.local.join(', ')}`);
          this.#prFixToWait(id, reasonSyncFailed(r.local));
          return;
        }
      }
    } catch (e) {
      events.emit(id, ERROR, `원격과 맞추기 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      this.#prFixToWait(id, reasonSyncFailed([]));
      return;
    }
    if (human) {
      s = this.#stillFixing(id);
      if (s === null) {
        return;
      }
      if (s.headSha !== null && !pushedOf(s).includes(s.headSha)) {
        // 사람의 피드백 = 지금 보이는 head 를 받아들임 — 이제 봇이 아는 head 다
        s.pushedShas = JSON.stringify([...pushedOf(s), s.headSha]);
        sessions.update(s);
        events.emit(id, INFO, `다른 커밋 ${shortSha(s.headSha)} 을(를) 받아들임(사람의 피드백)`);
      }
    } else {
      const head = await git.headSha(dir);
      s = this.#stillFixing(id);
      if (s === null) {
        return;
      }
      if (head !== '' && head !== s.headSha && !pushedOf(s).includes(head)) {
        // 확인과 수정 사이에 다른 커밋이 들어왔다 — 그 위에 덮어 올리지 않고 사람에게
        events.emit(id, REMOTE, `다른 커밋이 PR 에 들어옴: ${shortSha(head)} — 수정하지 않고 병합 대기로`);
        s.headSha = head;
        s.ciState = null;
        this.#c.wait.toMergeWait(s, reasonForeign(head));
        return;
      }
    }

    // 3) 같은 수정 세션이 고친다
    await refs.ensureReferences(s, null); // 다시 띄운 뒤여도 참고 저장소 worktree·안내를 되살린다
    s = this.#stillFixing(id);
    if (s === null) {
      return;
    }
    // 앞 회차가 끊겨 남은 안 올린 변경(시간 초과·한도·푸시 실패 …)이 있으면 지금 모습을 떠 둔다 — 세션이 이번 회차에 바꿨는지 가린다.
    // 못 뜨면(null) 가리지 않는다(지금처럼 남은 변경까지 올린다)
    const leftover = await git.changedFiles(dir).catch(() => [] as string[]);
    const before = leftover.length > 0 ? await git.diff(dir, ROUND_DIFF_MAX).catch(() => null) : null;
    s = this.#stillFixing(id);
    if (s === null) {
      return;
    }
    const tail = note + (leftover.length > 0 ? leftoverNote(leftover) : '');
    const prompt =
      (job.kind === 'human'
        ? prompts.prFeedbackPrompt(s, job.feedback)
        : reviewRow !== null
          ? prompts.reviewFixPrompt(s, findings, round, max, this.#c.d.reviewRules?.() ?? null)
          : prompts.ciFixPrompt(s, detail === null ? '' : ciFailureText(detail), round, max)) + tail;
    // 실행 이름은 「CI 수정」·「리뷰 지적 반영」·「PR 피드백」·「PR 검사」로 시작한다 — 화면 스테퍼가 CI 단계로 묶는다(화면 계약)
    const label = human ? 'PR 피드백 반영' : reviewRow !== null ? `리뷰 지적 반영 ${round}회차` : `CI 수정 ${round}회차`;
    const r = await this.#prAgentStep(id, label, prompt);
    if (r === null) {
      return;
    }
    if (!(await git.hasChanges(dir))) {
      if (this.#stillFixing(id) === null) {
        return;
      }
      const why = rebuttalOf(r.text);
      events.emit(id, INFO, why === null ? '수정 세션이 바꾼 것이 없음' : `수정 세션의 반박: ${abbreviate(why, 200)}`, r.text);
      if (reviewRow !== null && why !== null) {
        // 리뷰 지적에 반박: 그 지적들에 「반박」을 적어 둔다 — 다음 리뷰가 같은 지적을 또 내면 수정으로 넘기지 않고 사람에게 묻는다
        this.#c.review.markReview(reviewRow, 'rebutted', why);
        this.#prFixToWait(id, reasonReviewRebuttal(why));
        return;
      }
      this.#prFixToWait(id, why === null ? REASON_NOTHING : reasonRebuttal(why));
      return;
    }
    const declined = before === null ? null : rebuttalOf(r.text);
    if (declined !== null && (await git.diff(dir, ROUND_DIFF_MAX).catch(() => null)) === before) {
      // 변경은 있지만 앞 회차가 남긴 것 그대로이고, 세션은 고치지 않은 까닭(질문의 답 등)을 적었다 — 그 변경을 「반영」으로 올리면
      // 반쯤 된 변경이 올라가고 답은 어디에도 나가지 않는다. 올리지 않고 답을 까닭으로 사람에게(반박이 없으면 「이어서·다시 올려」로 보고 올린다)
      if (this.#stillFixing(id) === null) {
        return;
      }
      events.emit(
        id,
        INFO,
        `수정 세션의 반박(이번 회차에 바꾼 것 없음 — 앞 회차의 안 올린 변경은 올리지 않음): ${abbreviate(declined, 200)}`,
        r.text,
      );
      if (reviewRow !== null) {
        this.#c.review.markReview(reviewRow, 'rebutted', declined);
      }
      this.#prFixToWait(id, reasonRebuttalLeft(declined, leftover));
      return;
    }

    // 4) 봇 검사 — 실패하면 같은 세션에 한 번 더, 그래도 실패면 사람에게
    if (verifier.enabled()) {
      let checked = await this.#prChecks(id, dir);
      if (checked === null) {
        return;
      }
      if (!checked.ok) {
        events.emit(id, ERROR, '봇 검사 실패 — 같은 세션에 한 번 더 고치게 합니다', checked.report);
        if ((await this.#prAgentStep(id, 'PR 검사 반영', prompts.prChecksPrompt(checked.report))) === null) {
          return;
        }
        checked = await this.#prChecks(id, dir);
        if (checked === null) {
          return;
        }
        if (!checked.ok) {
          this.#prFixToWait(id, REASON_CHECKS_FAILED);
          return;
        }
      }
    }

    // 5) 같은 브랜치에 커밋을 더해 푸시 — 강제 푸시 없음
    s = this.#stillFixing(id);
    if (s === null) {
      return;
    }
    const message = human
      ? `fix: 피드백 반영 (#${s.issueNumber})`
      : reviewRow !== null
        ? `fix: 리뷰 지적 반영 (#${s.issueNumber}, ${round}회차)`
        : `fix: CI 실패 수정 (#${s.issueNumber}, ${round}회차)`;
    // C7(가): 커밋 → 봇의 SHA 를 먼저 적는다 → 푸시. 푸시와 기록 사이에 죽어도 다음 확인이 봇의 커밋을 남의 커밋으로 읽지 않는다
    // (`evaluate` 가 `pushed_shas` 에서 `head_sha` 보다 뒤에 적힌 head 를 봇의 새 커밋으로 집는다)
    let sha: string;
    try {
      sha = await git.commitFollowUp(dir, message);
    } catch (e) {
      events.emit(id, ERROR, `커밋 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      this.#prFixToWait(id, reasonCommitFailed(messageOf(e)));
      return;
    }
    const recorded = this.#stillFixing(id); // 커밋을 기다리는 사이의 중단·끝맺음 — 옛 객체로 쓰면 그 전이를 되돌린다
    if (recorded === null) {
      events.emit(id, INFO, `커밋 ${shortSha(sha)} 은(는) 만들었지만 그 사이 중단·종료 — 올리지 않음`);
      return;
    }
    recorded.pushedShas = JSON.stringify([...pushedOf(recorded), sha]);
    sessions.update(recorded);
    try {
      await git.pushFollowUp(dir, branch);
    } catch (e) {
      // 커밋은 풀렸다(변경은 작업트리에). SHA 는 빼지 않는다 — 원격이 받았는데 응답만 잃었으면 그 head 를 봇의 것으로 읽어야 한다(Q8)
      events.emit(id, ERROR, `푸시 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      this.#prFixToWait(id, reasonPushFailed(messageOf(e)));
      return;
    }
    if (reviewRow !== null) {
      // 고쳐 올렸다: 넘긴 지적에 「고침」을 적는다. 일부만 고치고 나머지는 반박했으면 그 글도 남긴다(다음 리뷰를 사람이 볼 때의 자료)
      this.#c.review.markReview(reviewRow, 'fix', rebuttalOf(r.text));
    }
    const live = this.#stillFixing(id);
    if (live === null) {
      // 푸시한 뒤 중단·GitHub 쪽 끝맺음이 들어왔다: 상태는 그쪽이 맡는다. 봇이 올린 SHA 는 푸시 전에 적어 두었다(다른 사람 커밋으로 읽지 않게)
      events.emit(id, REMOTE, `PR 에 커밋 더함 ${shortSha(sha)} (그 사이 중단·종료 — 상태는 바꾸지 않음)`);
      return;
    }
    events.emit(id, REMOTE, `PR 에 커밋 더함 ${shortSha(sha)} → origin/${branch}`);
    this.#c.check.toCiWait(live, sha);
    const pushed = human
      ? `${PFX}피드백 반영 푸시 ${sessionRef(live)}`
      : reviewRow !== null
        ? `${PFX}리뷰 지적 반영 푸시 ${sessionRef(live)} (${round}회차)`
        : `${PFX}CI 수정 푸시 ${sessionRef(live)} (${round}회차)`;
    notifier.sendSelf(`${pushed} — head ${shortSha(sha)}\nPR: ${live.prUrl ?? ''}\nCI 를 다시 지켜봅니다.`);
    this.#c.host.startNextIfIdle();
  }

  /** PR 수정 세션 하나. 멈췄거나 사람에게 넘겼으면 null(부르는 쪽은 그대로 끝낸다). */
  async #prAgentStep(id: number, label: string, prompt: string): Promise<RunResult | null> {
    const { events, notifier } = this.#c.d;
    try {
      const r = await this.#runPrAgent(id, label, prompt);
      if (this.#stillFixing(id) === null) {
        return null;
      }
      if (r.error) {
        this.#prFixToWait(id, reasonFixFailed(r.text));
        return null;
      }
      return r;
    } catch (e) {
      if (this.#stillFixing(id) === null) {
        return null; // 중단·GitHub 쪽 끝맺음이 프로세스를 끝냈다
      }
      if (e instanceof UsageLimitError) {
        notifier.notifyLimit(e);
        events.emit(id, ERROR, `${e.message} — 병합 대기로 넘깁니다(리셋 뒤 「피드백: 이어서 진행」)`, errorText(e));
        this.#prFixToWait(id, REASON_LIMIT);
        return null;
      }
      events.emit(id, ERROR, `PR 수정 세션 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      this.#prFixToWait(id, reasonFixFailed(messageOf(e)));
      return null;
    }
  }

  /**
   * 같은 수정 세션을 잇는다. 이어 쓸 세션이 없으면(세션 기록이 지워짐) 새 세션 id 로 PR 맥락(범위 diff)을 앞에 붙여 처음부터
   * — 판별은 포트의 `isSessionMissing`(어댑터를 가져오지 않는다).
   */
  async #runPrAgent(id: number, label: string, prompt: string): Promise<RunResult> {
    const { git, events, sessions, prompts } = this.#c.d;
    const s = this.#stillFixing(id);
    if (s === null) {
      throw new Error('PR 수정이 멈춤');
    }
    if (s.claudeSessionId !== null) {
      try {
        return await this.#c.host.runAgent(s, label, true, this.#c.config.fixTools, prompt, true);
      } catch (e) {
        if (!isSessionMissing(e)) {
          throw e;
        }
      }
    }
    const base = prBaseOf(s);
    const diff =
      s.headSha === null || base === ''
        ? '(없음)'
        : await git.rangeDiff(git.repoDir(s.projectPath), base, s.headSha, 20_000).catch(() => '(PR 변경을 읽지 못함)');
    const cur = this.#stillFixing(id);
    if (cur === null) {
      throw new Error('PR 수정이 멈춤');
    }
    cur.claudeSessionId = this.#c.newId();
    sessions.update(cur);
    events.emit(id, INFO, `이어 쓸 수정 세션이 없어 새 세션(${cur.claudeSessionId})에 PR 맥락을 넣어 다시 시작합니다`);
    return this.#c.host.runAgent(cur, label, false, this.#c.config.fixTools, `${prompts.prFreshPrompt(cur, diff)}\n${prompt}`, true);
  }

  /** PR 수정 뒤 봇 검사(바뀐 파일 기준). 멈췄으면 null. */
  async #prChecks(id: number, dir: string): Promise<{ readonly ok: boolean; readonly report: string } | null> {
    const { git, verifier, events } = this.#c.d;
    const s = this.#stillFixing(id);
    if (s === null) {
      return null;
    }
    const changed = await git.changedFiles(dir);
    const checks = await verifier.runChecks(dir, s.projectPath, changed, () => this.#stillFixing(id) === null);
    if (this.#stillFixing(id) === null) {
      return null; // 멈춘 검사의 결과는 남기지 않는다
    }
    for (const c of checks) {
      events.emit(
        id,
        c.ok || c.skipped ? INFO : ERROR,
        `[${checkStatus(c)}] ${c.name}${c.skipped ? '' : ` (${Math.floor(c.elapsedMs / 1000)}s)`}`,
        c.output,
      );
    }
    return { ok: allOk(checks), report: checkReport(checks) };
  }
}
