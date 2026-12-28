import { AgentTimeoutError, type RunResult, UsageLimitError } from '../agent/coding-agent.ts';
import { errorText } from '../ops/alerts.ts';
import type { AgentContext } from './agent-context.ts';
import { ERROR, GIT } from './event-bus.ts';
import { PFX } from './pr-shared.ts';
import { DESIGN_WAIT, FIXING, type IssueSession, REVIEW_WAIT, sessionRef } from './session.ts';
import { abbreviate, askReview, hasRealSummary, lastLine, section } from './texts.ts';

/** 코드 수정: 첫 수정, 피드백 수정, 검증 실패 뒤 자동 재수정, 끊긴 수정의 처리, 리뷰 대기 보고. */
export class AgentFix {
  readonly #c: AgentContext;

  constructor(c: AgentContext) {
    this.#c = c;
  }

  /**
   * 코드 수정. `feedback` 이 null 이면 설계 승인 뒤의 첫 수정이다.
   * `approveNote`: 설계 승인과 함께 온 코멘트 — 설계안에 더해 따를 추가 지시로 프롬프트에 붙인다.
   * `auto`: 설계 확인 자동으로 시작했다(알림 문구만 다르다).
   */
  async fix(s: IssueSession, feedback: string | null, approveNote: string | null, auto = false): Promise<void> {
    const { notifier, refs, projects, events, git, sessions, prompts, usage } = this.#c.d;
    const first = feedback === null;
    if (!first) {
      s.feedbackRounds += 1;
    }
    this.#c.transition(s, FIXING);
    const start = first
      ? `${auto ? '설계 확인 자동' : '설계 승인'} — 코드 수정을 시작합니다. (수 분 소요)`
      : '피드백 반영해 코드를 추가 수정합니다…';
    notifier.send(PFX + start);
    await refs.ensureReferences(s, null); // 다시 띄운 뒤의 피드백 회차여도 참고 저장소 worktree·안내를 되살린다

    let rebased: string | null = null;
    if (first) {
      // 기준 브랜치: 보통 작업은 세션을 시작할 때 정한 것 그대로, hotfix 는 배포 브랜치 — 다르면 작업트리를 그 기준으로 다시 받는다
      const p = await projects.project(s.projectPath);
      const want = await this.#c.plannedBase(s);
      if (s.baseBranch === null || want !== s.baseBranch) {
        events.emit(s.id, GIT, `기준 브랜치 변경 ${s.baseBranch} → ${want} (작업 유형 ${s.workType}): 작업트리 재생성`);
        await git.prepare(p.path, p.httpUrl, want, s.issueNumber);
        s.baseBranch = want;
        sessions.update(s);
        rebased = want;
      }
    }
    const prompt = first
      ? prompts.fixPrompt(s) +
        (rebased === null
          ? ''
          : `\n\n참고: 작업트리를 origin/${rebased} 기준으로 새로 받았습니다(분석 때와 기준 브랜치가 다름). 파일 내용이 분석 때와 다를 수 있으니 수정 전 다시 읽으세요.`) +
        (this.#c.d.gate.on(s.projectPath)
          ? '\n\n새로 쓴 시험이 수정 전 코드에서 실패하는지는 플랫폼이 검증 단계에서 확인합니다. 그것을 보려고 고친 파일을 되돌리지 마세요.'
          : '') +
        (approveNote === null ? '' : `\n\n사용자가 설계를 승인하면서 남긴 추가 지시(설계안과 어긋나면 이 지시가 우선):\n${approveNote}`)
      : `사용자 피드백:\n${feedback}\n\n피드백을 반영해 코드를 추가 수정하고, 같은 출력 형식(## 변경 요약 / ## 검증 결과 / ## 커밋 메시지)으로 전체 변경 기준으로 다시 출력하세요. ` +
        "피드백이 질문이면 먼저 '## 답변' 절에 답하세요. git 명령으로 커밋/브랜치를 만들지 마세요.";
    let r: RunResult;
    try {
      r = await this.#c.runAgent(s, first ? '코드 수정' : `추가 수정 ${s.feedbackRounds}`, true, this.#c.config.fixTools, prompt, true);
    } catch (e) {
      if (e instanceof AgentTimeoutError) {
        if (await this.#interruptedToReview(s, e.message)) {
          return;
        }
        throw e;
      }
      if (e instanceof UsageLimitError) {
        notifier.notifyLimit(e);
        if (await this.#interruptedToReview(s, e.message)) {
          this.#c.limitPaused.set(s.id, 'FIX'); // 리셋 뒤 자동으로 「이어서 진행」
          return;
        }
        // 아직 아무것도 못 고쳤으면 설계 확인 대기로 되돌려 리셋 뒤 「진행」으로 다시 시작할 수 있게
        events.emit(s.id, ERROR, `${e.message} — 변경 없음, 설계 확인 대기로 되돌립니다`, errorText(e));
        if (rebased !== null) {
          // 이번에 다시 받은 기준(hotfix 의 배포 브랜치)을 비운다 — 유형을 바꿔 다시 진행하면 그 유형의 기준에서 다시 받게
          s.baseBranch = null;
        }
        this.#c.toWait(s, DESIGN_WAIT);
        this.#c.notifyWait(
          `${PFX}사용량 한도로 수정을 시작하지 못했습니다 ${sessionRef(s)}. 초기화(${usage.limitUntilText()}) 후 「진행」으로 다시 시작하세요.`,
        );
        return;
      }
      throw e;
    }
    await this.#afterFix(s, r);
  }

  /** 검증 실패 → 자동 재수정(사용자 피드백 회차로 세지 않는다). 같은 에이전트 세션을 이어 가므로 맥락이 유지된다. */
  async fixAuto(s: IssueSession, failureReport: string): Promise<void> {
    const { notifier } = this.#c.d;
    this.#c.transition(s, FIXING);
    notifier.send(`${PFX}검증 실패 → 자동 재수정 ${s.verifyRounds}/${this.#c.config.verify.maxRetries} (${sessionRef(s)})`);
    const prompt =
      `자동 검증에서 실패했습니다. 아래 검사 결과와 리뷰어의 수정 요청을 반영해 코드를 고치세요.\n\n${failureReport}` +
      '\n\n프레임워크나 라이브러리의 동작을 근거로 한 수정 요청은 이 저장소가 쓰는 버전에서도 맞는지 빌드 파일(package.json, pom.xml, pyproject.toml 등)로 먼저 확인하세요. ' +
      "다른 버전의 동작이라 맞지 않으면 그 요청은 반영하지 말고 '## 변경 요약' 에 버전과 까닭을 적으세요." +
      '\n\n같은 출력 형식(## 변경 요약 / ## 검증 결과 / ## 커밋 메시지)으로 전체 변경 기준으로 다시 출력하세요. ' +
      'git 명령으로 커밋/브랜치를 만들지 마세요.';
    let r: RunResult;
    try {
      r = await this.#c.runAgent(s, `검증 반영 수정 ${s.verifyRounds}`, true, this.#c.config.fixTools, prompt, true);
    } catch (e) {
      if (e instanceof AgentTimeoutError) {
        if (await this.#interruptedToReview(s, e.message)) {
          return;
        }
        throw e;
      }
      if (e instanceof UsageLimitError) {
        notifier.notifyLimit(e);
        if (await this.#interruptedToReview(s, e.message)) {
          this.#c.limitPaused.set(s.id, 'FIX');
          return;
        }
      }
      throw e;
    }
    await this.#afterFix(s, r);
  }

  /** 수정 세션 결과 처리: diff 기록 → (검증 단계) → 리뷰 대기. */
  async #afterFix(s: IssueSession, r: RunResult): Promise<void> {
    const { git, events, sessions, verifier } = this.#c.d;
    if (r.error) {
      // 사용량 한도·API 오류 등으로 세션이 끊겨도 작업트리에 변경이 있으면 버리지 않고 리뷰 대기로(「피드백: 이어서 진행」으로 다시 잇는다)
      if (await this.#interruptedToReview(s, `수정 세션 오류: ${abbreviate(r.text, 200)}`)) {
        return;
      }
      throw new Error(`수정 실패: ${abbreviate(r.text, 300)}`);
    }
    const stat = await git.diffStat(this.#c.dirOf(s));
    events.emit(s.id, GIT, `git diff --stat: ${abbreviate(lastLine(stat), 120)}`, stat);
    s.changeSummary = r.text;
    sessions.update(s);
    if (verifier.enabled() && stat.trim() !== '') {
      await this.#c.verify.verify(s);
      return;
    }
    await this.toReviewWait(s, null);
  }

  /**
   * 수정 세션이 비정상으로 끝났을 때(상한·한도·오류) 작업트리에 변경이 있으면 버리지 않고 리뷰 대기로 넘긴다 —
   * 사용자가 diff 를 보고 「피드백: 이어서 진행」으로 같은 에이전트 세션을 이을 수 있다. 변경이 없으면 false(→ 실패 처리).
   */
  async #interruptedToReview(s: IssueSession, reason: string): Promise<boolean> {
    const { git, events, sessions } = this.#c.d;
    if (this.#c.pr.abortRequested.has(s.id)) {
      return false;
    }
    let stat: string;
    try {
      stat = await git.diffStat(this.#c.dirOf(s));
    } catch {
      return false;
    }
    if (stat.trim() === '') {
      return false;
    }
    events.emit(s.id, ERROR, `수정 단계 중단: ${reason} — 작업트리 변경을 보존하고 리뷰 대기로 넘깁니다`, stat);
    // 앞 회차의 진짜 요약(## 변경 요약 / ## 커밋 메시지)이 있으면 지우지 않는다 — 안내문이 커밋 제목·PR 본문으로 올라간 일이 있었다
    const note =
      `## 중단 안내\n⏱ ${reason}\n세션이 중간에 끊겨 이번 라운드의 보고가 없습니다. 아래 diff --stat과 대시보드 diff로 확인하세요.\n` +
      '이어서 하려면 「피드백: 이어서 진행」(같은 세션을 재개해 남은 작업을 계속), 이대로 올리려면 「진행」(푸시 전에 변경 요약을 다시 생성합니다).';
    const prev = s.changeSummary;
    s.changeSummary = prev !== null && hasRealSummary(prev) ? `${prev.trim()}\n\n${note}` : note;
    sessions.update(s);
    await this.toReviewWait(s, null);
    return true;
  }

  /** 리뷰 대기로 전이 + 보고(변경 요약 · 검증 결과 · diff stat). */
  async toReviewWait(s: IssueSession, verifyLine: string | null): Promise<void> {
    const stat = await this.#c.d.git.diffStat(this.#c.dirOf(s));
    this.#c.toWait(s, REVIEW_WAIT);
    let verifyBlock = '';
    if (verifyLine !== null) {
      // 리뷰어의 「## 근거」 절. 검증 결과에서 바로 찾는다: 리뷰어 글이 `## 판정` 으로 시작하므로 「## 독립 리뷰」 절의 본문은
      // 늘 비어 있다(Java 는 그 빈 본문에서 근거를 찾아 이 줄이 한 번도 나오지 않았다).
      const result = s.verifyResult ?? '';
      const reason = section(result, '근거');
      verifyBlock =
        `\n\n## 검증\n${verifyLine}` +
        (reason.trim() === '' || reason === result.trim() ? '' : `\n리뷰어 근거: ${abbreviate(reason.trim(), 600)}`) +
        `\n자세한 검사 결과: ${this.#c.dashboardUrl(s)} (검증 탭)`;
    }
    this.#c.notifyWait(
      `${PFX}수정 완료 ${sessionRef(s)}\n\n${s.changeSummary}${verifyBlock}` +
        `\n\n## git diff --stat\n${stat.trim() === '' ? '(변경 없음)' : stat.trim()}\n\n${askReview()}`,
    );
  }
}
