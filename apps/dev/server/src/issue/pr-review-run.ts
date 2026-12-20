import { homedir } from 'node:os';
import { dirname } from 'node:path';

import { realPathOr } from '@forgestead/agent-core/platform/real-path.ts';

import { type ReviewPass, type ReviewRun, UsageLimitError } from '../agent/coding-agent.ts';
import type { PrReviewView, ReviewLevel } from '../api/agent.ts';
import { errorText } from '../ops/alerts.ts';
import { CLAUDE, ERROR, INFO, REMOTE } from './event-bus.ts';
import type { PrContext } from './pr-context.ts';
import { doneLine, messageOf, prBaseOf, SessionLeftPrStage } from './pr-shared.ts';
import { judgeReview, markDisposition, repeatsRebutted, REVIEW_MAX_LINES, reviewCommentBody } from './review.ts';
import { findingsOf, type PrReviewRow, reviewView } from './review-store.ts';
import { CI_WAIT, type IssueSession, MERGE_WAIT, PR_FIXING, PR_REVIEWING } from './session.ts';
import {
  abbreviate,
  isReviewConfigPath,
  isTestPath,
  REASON_AUTOMATION_OFF,
  REASON_REVIEW_EMPTY,
  REASON_REVIEW_REPEAT,
  reasonReviewBroken,
  reasonReviewConfig,
  reasonReviewFixMax,
  reasonReviewTooBig,
  reasonReviewTree,
  reasonWorktree,
  shortSha,
} from './texts.ts';

/** 한 번의 리뷰 요청에서 재시도까지의 횟수(주 차례가 온전하지 않으면 한 번 더). */
const REVIEW_ATTEMPTS = 2;

/** PR 리뷰(PR_REVIEWING — CI 통과 뒤, 3.6.0): 범위·가드 → 리뷰 세션 → 판정·기록 → 전이. */
export class PrReviewRun {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /** 세션의 PR 리뷰 기록(최근 순, 최대 20) — 세션 상세 화면의 「리뷰」 절. */
  reviewsOf(id: number): PrReviewView[] {
    return this.#c.d.reviews.listFor(id).map(reviewView);
  }

  /**
   * 칸 하나를 받아 PR 리뷰를 시작한다(await 없음 — `claimPrFix` 와 같은 틀). 그 사이 자동화·리뷰를 껐거나 이 head 를 이미 리뷰했거나
   * 사람이 이 head 의 병합을 시도했으면(`passWithoutReview`) 사람에게 넘기고 false. 칸 고르기 안에서 불리므로 `toMergeWait` 가 다음 건을 다시 고르지 않게 한다.
   * `s` 는 방금 읽은 CI_WAIT 세션이어야 한다.
   */
  claimPrReview(s: IssueSession): boolean {
    const settled = this.#c.policy.passWithoutReview(s, s.ciState);
    if (settled !== null) {
      this.#c.wait.toMergeWait(s, settled, { next: false });
      return false;
    }
    s.waitReason = null;
    this.#c.host.transition(s, PR_REVIEWING);
    return true;
  }

  /** PR_REVIEWING 그대로이고 중단 표시가 없으면 DB 의 최신 세션, 아니면 null — 중단·GitHub 쪽 끝맺음·남의 커밋이 상태를 가져갔다. */
  stillReviewing(id: number): IssueSession | null {
    if (this.#c.abortRequested.has(id)) {
      return null;
    }
    const s = this.#c.d.sessions.find(id);
    return s !== null && s.state === PR_REVIEWING ? s : null;
  }

  /** PR_REVIEWING 이 그대로일 때만 사람에게(MERGE_WAIT). */
  #reviewToWait(id: number, reason: string): void {
    const s = this.stillReviewing(id);
    if (s === null) {
      return;
    }
    this.#c.d.events.emit(id, INFO, `PR 리뷰 끝 → 병합 대기: ${abbreviate(reason, 200)}`);
    this.#c.wait.toMergeWait(s, reason);
  }

  /** 돌고 있는 리뷰 세션을 끝낸다(없으면 아무 일도 없다). */
  killReview(id: number, why: string): void {
    this.#c.gateWaits.get(id)?.abort(); // 관문이 UNKNOWN 을 다시 읽으려고 기다리는 중이면 끊는다(깨어나 상태를 보고 물러난다)
    const review = this.#c.reviewSessions.get(id);
    if (review !== undefined && this.#c.d.agent.kill(review)) {
      this.#c.d.events.emit(id, INFO, `${why} 돌던 리뷰 세션을 종료`);
    }
  }

  /**
   * PR 리뷰: 작업트리 확인 → 범위(merge-base) → 가드·크기·수준 → 리뷰 세션 → 판정 → 기록(`pr_review`) → PR 코멘트 → 전이.
   * 칸을 쥔 채 돈다. 예외를 밖으로 내지 않는다 — 예상하지 못한 예외(git 호출 등)도 사람에게 넘긴다. CI_WAIT 로 되돌리지 않는다:
   * 통과 상태로 머무는 세션은 1분마다 다시 집혀 리뷰가 되풀이된다(사용량 한도만 예외 — 한도 동안에는 집지 않는다).
   * 끝나면 중단 표시를 지운다(`prFix` 와 같은 까닭).
   */
  async prReview(id: number): Promise<void> {
    try {
      await this.#prReviewSteps(id);
    } catch (e) {
      if (this.stillReviewing(id) !== null) {
        this.#c.d.events.emit(id, ERROR, `PR 리뷰 중 오류: ${abbreviate(messageOf(e), 300)}`, errorText(e));
        this.#reviewToWait(id, reasonReviewBroken(messageOf(e)));
      }
    } finally {
      this.#c.reviewSessions.delete(id);
      this.#c.abortRequested.delete(id);
    }
  }

  /** 모든 `await` 뒤에 `stillReviewing` 을 본다 — 아니면 아무것도 쓰지 않고(행·PR 코멘트·전이) 물러난다. */
  async #prReviewSteps(id: number): Promise<void> {
    const { events, git, reviews, automation, github, sessions } = this.#c.d;
    let s = this.stillReviewing(id);
    if (s === null) {
      const cur = sessions.find(id);
      events.emit(
        id,
        INFO,
        `줄 서 있던 PR 리뷰 버림 — 세션이 ${cur?.state ?? '없음'}${this.#c.abortRequested.has(id) ? ' (중단 요청)' : ''}`,
      );
      return;
    }
    const head = s.headSha;
    const baseBranch = prBaseOf(s);
    if (head === null || baseBranch === '') {
      this.#reviewToWait(id, reasonReviewBroken('PR 의 head·기준 브랜치를 모릅니다'));
      return;
    }
    const local = s.ciState === 'local_success';

    // 1) 작업트리: PR head 그대로이고 안 올린 변경이 없어야 한다 — 리뷰 세션은 `git diff HEAD`(안 올린 변경)도 읽는다.
    //    끊긴 PR 수정이 남긴 변경이나 원격에서 다시 만든 작업트리의 다른 커밋을 「이 PR 의 리뷰」로 적지 않는다
    let dir: string;
    try {
      dir = await this.#c.policy.prWorktree(s);
    } catch (e) {
      if (!(e instanceof SessionLeftPrStage) && this.stillReviewing(id) !== null) {
        events.emit(id, ERROR, `작업트리 준비 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
        this.#reviewToWait(id, reasonWorktree(messageOf(e)));
      }
      return;
    }
    const treeHead = await git.headSha(dir);
    const dirty = await git.changedFiles(dir);
    if (this.stillReviewing(id) === null) {
      return;
    }
    if (treeHead !== head) {
      events.emit(id, ERROR, `리뷰하지 않음 — 작업트리 HEAD(${shortSha(treeHead) || '없음'})가 PR head(${shortSha(head)})와 다름`);
      this.#reviewToWait(id, reasonReviewTree(null));
      return;
    }
    if (dirty.length > 0) {
      events.emit(id, ERROR, '리뷰하지 않음 — 작업트리에 안 올린 변경이 남아 있음', dirty.join('\n'));
      this.#reviewToWait(id, reasonReviewTree(dirty));
      return;
    }

    // 2) 범위: 기준 브랜치를 받고 merge-base 를 SHA 로 고정한다 — 뒤의 파일 목록·크기·리뷰 세션이 같은 범위를 본다
    await this.#c.policy.fetchBase(dir, baseBranch);
    const base = await git.mergeBase(dir, `origin/${baseBranch}`);
    const files = await git.changedSinceNoRenames(dir, base);
    if (this.stillReviewing(id) === null) {
      return;
    }
    if (files.length === 0) {
      this.#reviewToWait(id, REASON_REVIEW_EMPTY);
      return;
    }
    const config = files.filter(isReviewConfigPath);
    if (config.length > 0) {
      // 리뷰 세션이 읽는 지침·설정을 이 PR 이 바꿨다 — 리뷰어가 그 PR 이 쓴 지침을 따르게 되므로 띄우지 않는다
      events.emit(id, INFO, '리뷰 설정 파일이 바뀐 PR — 자동 리뷰를 건너뜁니다', config.join('\n'));
      this.#reviewToWait(id, reasonReviewConfig(config));
      return;
    }
    const lines = await git.rangeStat(dir, base);
    s = this.stillReviewing(id);
    if (s === null) {
      return;
    }
    if (lines > REVIEW_MAX_LINES) {
      events.emit(id, INFO, `변경이 커서(${lines}줄) 리뷰하지 않습니다 — 상한 ${REVIEW_MAX_LINES}줄`);
      this.#reviewToWait(id, reasonReviewTooBig(lines, REVIEW_MAX_LINES));
      return;
    }
    // 준비하는 사이 자동화·리뷰를 껐으면 띄우지 않는다
    const settled = this.#c.policy.passWithoutReview(s, s.ciState);
    if (settled !== null) {
      this.#reviewToWait(id, settled);
      return;
    }
    let level: ReviewLevel = automation.reviewLevel() === 'medium' ? 'medium' : 'low';
    let levelNote: string | null = null;
    const tests = files.filter(isTestPath).length;
    // 자동 병합 관문(observe·on)은 low 리뷰가 시험 파일을 읽지 않은 통과를 걸림으로 본다 — 시험 파일이 하나라도 있으면 그 회차만 medium
    const gateWatches = automation.autoMerge() !== 'off';
    if (level === 'low' && (tests === files.length || (gateWatches && tests > 0))) {
      // low 는 시험 파일을 뺀 diff 만 읽는다 — 시험만 바꾼 PR 은 아무것도 보지 않게 된다
      level = 'medium';
      if (tests === files.length) {
        levelNote = '시험 파일만 바뀌어 medium 으로';
        events.emit(id, INFO, '바뀐 파일이 모두 시험 파일 — 이번 회차는 medium 수준으로 리뷰합니다');
      } else {
        levelNote = `시험 파일 ${tests}개가 있어 medium 으로(자동 병합 관문)`;
        events.emit(id, INFO, `바뀐 파일에 시험 파일 ${tests}개 — 자동 병합 관문이 보므로 이번 회차는 medium 수준으로 리뷰합니다`);
      }
    }

    // 3) 같은 변경(patch-id)을 이 세션이 이미 통과시켰으면 다시 리뷰하지 않는다(3.9.0 — 기준 브랜치를 합친 병합 커밋 등).
    //    앞 행을 이 head 로 옮겨 적고(엔진·수준·거부 수 그대로) 관문으로 간다. 앞 리뷰의 수준이 이번 수준보다 낮으면 다시 리뷰한다
    const round = reviews.countFor(id) + 1;
    const patchId = await git.patchId(dir, base).catch(() => null);
    s = this.stillReviewing(id);
    if (s === null || s.headSha !== head) {
      return;
    }
    const prior = patchId === null ? null : reviews.reusePass({ sessionId: id, round, headSha: head, baseSha: base, patchId, level });
    if (prior !== null) {
      events.emit(id, INFO, `PR 리뷰 ${round}회차: ${prior.round}회차에 통과한 변경과 같음(patch-id) — 다시 리뷰하지 않습니다`);
      await this.#c.gate.afterReviewPass(id, head, dir, base, files, local);
      return;
    }

    // 4) 리뷰 세션(온전하지 않으면 한 번 더)
    const rules = this.#c.d.reviewRules?.() ?? null;
    const passes = await this.#runReview(id, dir, base, level, rules, round);
    if (passes === null) {
      return;
    }

    // 5) 판정과 기록 — 여기부터 행을 쓰기까지 await 가 없다
    const judged = judgeReview(passes, files, { rulesExpected: rules !== null });
    const why = [levelNote, judged.why].filter((x): x is string => x !== null && x !== '').join(' · ') || null;
    s = this.stillReviewing(id);
    if (s === null || s.headSha !== head) {
      return; // 중단·끝맺음·남의 커밋 — 끝난 PR 에 리뷰 기록·코멘트를 남기지 않는다
    }
    const row = reviews.insert({
      sessionId: id,
      round,
      headSha: head,
      baseSha: base,
      patchId,
      engine: judged.engine,
      level,
      ranOk: judged.ranOk,
      why,
      raw: judged.raw,
      findings: judged.findings,
      verdict: judged.verdict,
      denials: passes.reduce((n, p) => n + p.denials, 0),
    });
    const outcome =
      judged.verdict === 'pass'
        ? '통과'
        : judged.verdict === 'fail'
          ? `지적 ${judged.important}건(important)`
          : `판정 없음 — ${why ?? '온전하지 않음'}`;
    events.emit(id, judged.verdict === 'none' ? ERROR : INFO, `PR 리뷰 ${round}회차 판정: ${outcome}`, judged.raw);

    // 6) PR 코멘트(회차마다 하나) — 실패해도 리뷰 결과는 그대로 쓴다
    if (s.prNumber !== null) {
      const body = reviewCommentBody({
        round,
        headSha: head,
        engine: judged.engine,
        level,
        verdict: judged.verdict,
        why,
        findings: judged.findings,
        agentName: this.#c.host.agentName(),
        roots: this.#privateRoots(s, dir),
      });
      try {
        await github.comment(s.projectPath, s.prNumber, body);
        events.emit(id, REMOTE, `PR #${s.prNumber} 에 리뷰 ${round}회차 코멘트 남김`);
      } catch (e) {
        events.emit(id, ERROR, `PR 리뷰 코멘트 실패(리뷰 결과는 그대로 씁니다): ${abbreviate(messageOf(e), 200)}`);
      }
    }

    // 7) 전이 — 다시 읽어 PR_REVIEWING·head 그대로일 때만
    s = this.stillReviewing(id);
    if (s === null || s.headSha !== head) {
      return;
    }
    if (judged.verdict === 'pass') {
      // 리뷰 통과 알림을 따로 보내지 않는다 — 병합 대기 알림(또는 자동 병합 완료 알림) 하나로
      await this.#c.gate.afterReviewPass(id, head, dir, base, files, local);
      return;
    }
    if (judged.verdict === 'none') {
      this.#c.wait.toMergeWait(s, reasonReviewBroken(why));
      return;
    }
    if (!this.#c.host.prAutomationOn()) {
      this.#c.wait.toMergeWait(s, REASON_AUTOMATION_OFF); // 리뷰하는 사이 자동화를 껐다 — 고치지 않고 사람에게
      return;
    }
    const earlier = reviews
      .listFor(id)
      .filter((r) => r.id !== row.id)
      .flatMap(findingsOf);
    if (repeatsRebutted(judged.findings, earlier)) {
      events.emit(id, INFO, '앞 회차에서 수정 세션이 반박한 지적이 다시 나옴 — 다시 고치게 하지 않고 사람에게');
      this.#c.wait.toMergeWait(s, REASON_REVIEW_REPEAT);
      return;
    }
    const max = automation.reviewFixMax();
    if (s.reviewFixRounds >= max) {
      this.#c.wait.toMergeWait(s, reasonReviewFixMax(max));
      return;
    }
    s.reviewFixRounds += 1;
    s.waitReason = null;
    this.#c.host.transition(s, PR_FIXING);
    const reviewId = row.id;
    // 같은 세션 줄에 잇는다(이 리뷰 작업이 끝난 뒤 돈다). 칸은 다시 받는다
    this.#c.queue.submitFor(id, () => this.#c.fix.prFix(id, { kind: 'review', reviewId }));
  }

  /**
   * 리뷰 세션을 돌린다. 주 차례가 온전하지 않으면(`ran=false`·지적을 읽지 못함) 한 번 더 — 앞에서 온전했던 규칙 차례는 다시 돌리지 않는다.
   * 돌려주는 값: 판정에 쓸 차례들(두 번 다 온전하지 않으면 마지막 것 — 판정이 「없음」이 된다).
   * null = 물러났거나(중단·끝맺음이 세션을 끝냄) 여기서 이미 처리했다: 사용량 한도 → CI_WAIT(통과 상태 그대로 — 한도가 풀리면 다시 집힌다),
   * 시간 초과·오류 → 병합 대기.
   */
  async #runReview(
    id: number,
    dir: string,
    base: string,
    level: ReviewLevel,
    rules: string | null,
    round: number,
  ): Promise<readonly ReviewPass[] | null> {
    const { events, agent, notifier } = this.#c.d;
    const models = this.#c.d.models();
    const label = `PR 리뷰 ${round}회차`;
    let keptRules: ReviewPass | null = null;
    let last: readonly ReviewPass[] = [];
    for (let attempt = 1; attempt <= REVIEW_ATTEMPTS; attempt++) {
      if (this.stillReviewing(id) === null) {
        return null; // 끊긴 리뷰의 결과로 다시 돌리지 않는다(중단 뒤에 리뷰 세션이 하나 더 뜨지 않게)
      }
      const reviewSession = this.#c.newId();
      this.#c.reviewSessions.set(id, reviewSession);
      // 실행 이름은 「PR 리뷰」로 시작한다 — 화면 스테퍼가 리뷰 칸으로 묶는다(화면 계약)
      events.emit(
        id,
        CLAUDE,
        `▶ ${label} 시작 (${models.reviewModel}/${models.reviewEffort}, 새 세션, 수준 ${level}${attempt > 1 ? ', 다시' : ''})`,
        `리뷰 범위: ${base}...HEAD${rules === null ? '' : `\n\n--- 맞춤 규칙 ---\n${rules}`}`,
      );
      let run: ReviewRun;
      try {
        run = await agent.review({
          cwd: dir,
          sessionId: reviewSession,
          base,
          level,
          rules: keptRules === null ? rules : null,
          listener: (kind, message, detail) => {
            events.emit(id, kind, message, detail);
            if (this.stillReviewing(id) === null && agent.kill(reviewSession)) {
              events.emit(id, INFO, '리뷰할 세션이 아니게 됨 — 뒤늦게 뜬 리뷰 세션 종료'); // 프로세스가 뜨기 전에 온 중단·끝맺음
            }
          },
        });
      } catch (e) {
        if (this.stillReviewing(id) === null) {
          return null; // 중단·GitHub 쪽 끝맺음·남의 커밋이 리뷰 세션을 끝냈다
        }
        if (e instanceof UsageLimitError) {
          notifier.notifyLimit(e);
          events.emit(id, ERROR, `${e.message} — CI 확인으로 되돌립니다(한도가 풀리면 다시 리뷰)`, errorText(e));
          const cur = this.stillReviewing(id);
          if (cur !== null) {
            cur.waitReason = null;
            this.#c.host.transition(cur, CI_WAIT); // CI 표시는 통과 그대로 둔다. 한도 동안에는 `#startNextIfIdle` 이 집지 않는다
          }
          return null;
        }
        events.emit(id, ERROR, `PR 리뷰 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
        this.#reviewToWait(id, reasonReviewBroken(messageOf(e)));
        return null;
      } finally {
        this.#c.reviewSessions.delete(id);
      }
      events.emit(id, CLAUDE, doneLine(label, run.result, true), run.result.text);
      const main = run.passes.find((p) => p.engine !== 'rules') ?? null;
      const rulesPass: ReviewPass | null = run.passes.find((p) => p.engine === 'rules') ?? keptRules;
      last = [...(main === null ? [] : [main]), ...(rulesPass === null ? [] : [rulesPass])];
      if (main !== null && main.ran && main.findings !== null) {
        return this.stillReviewing(id) === null ? null : last;
      }
      if (rulesPass !== null && rulesPass.ran && rulesPass.findings !== null) {
        keptRules = rulesPass;
      }
      if (attempt < REVIEW_ATTEMPTS) {
        events.emit(id, ERROR, `리뷰가 온전하지 않음(${abbreviate(main?.why ?? '결과 없음', 200)}) — 한 번 더 돌립니다`);
      }
    }
    return this.stillReviewing(id) === null ? null : last;
  }

  /** PR 코멘트에 싣는 글에서 지울 이 PC 의 절대 경로: 작업트리·작업 디렉터리(각각 링크를 푼 표기도)·사용자 홈. */
  #privateRoots(s: IssueSession, dir: string): string[] {
    const workDir = dirname(this.#c.d.git.repoDir(s.projectPath));
    return [...new Set([dir, realPathOr(dir), workDir, realPathOr(workDir), homedir()])];
  }

  /**
   * 리뷰 지적 수정의 결과를 그 리뷰 행에 적는다: 수정으로 넘긴 지적(범위 안 important)의 처리와 수정 세션의 반박 글.
   * **부른 바로 뒤(await 없이)에 세션의 전이나 `sessions.update` 가 따라와야 한다**(화면 계약) — 화면의 목록 조회는 세션의 상태·고친 시각이
   * 바뀔 때만 상세(리뷰 기록)를 다시 읽는다. 행만 고치고 끝내면 화면에 처리·반박이 보이지 않는다.
   */
  markReview(row: PrReviewRow, disposition: 'fix' | 'rebutted', rebuttal: string | null): void {
    this.#c.d.reviews.setOutcome(
      row.id,
      markDisposition(findingsOf(row), disposition),
      rebuttal === null ? null : abbreviate(rebuttal, 4000),
    );
  }
}
