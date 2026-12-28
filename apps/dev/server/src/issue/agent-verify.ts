import { type RunResult, UsageLimitError } from '../agent/coding-agent.ts';
import { errorText } from '../ops/alerts.ts';
import { detectLibraries } from '../skill/libraries.ts';
import type { AgentContext } from './agent-context.ts';
import { CLAUDE, ERROR, INFO, REPLY } from './event-bus.ts';
import { doneLine, messageOf, PFX } from './pr-shared.ts';
import { type IssueSession, sessionRef, VERIFYING } from './session.ts';
import { abbreviate } from './texts.ts';
import { allOk, anyCheckPassed, checkStatus, parseVerdict, report as checkReport, type Verdict, VERIFY_FAILED } from './verify-report.ts';

/** 검증: 플랫폼 검사와 독립 리뷰어, 통과했을 때의 자동 올리기. */
export class AgentVerify {
  readonly #c: AgentContext;

  constructor(c: AgentContext) {
    this.#c = c;
  }

  /**
   * 검증 단계: 플랫폼이 직접 돌리는 검사(문법·빌드) + 독립 리뷰어 세션(새 에이전트 세션, 읽기 전용).
   * 실패하면 실패 보고를 넣어 자동 재수정(상한 `ISSUE_VERIFY_MAX_RETRIES`), 그래도 실패하면 보고와 함께 리뷰 대기로 올린다.
   */
  async verify(s: IssueSession): Promise<void> {
    const { sessions, notifier, git, events, verifier, gate, github, agent, prompts, usage } = this.#c.d;
    const cfg = this.#c.config.verify;
    const id = s.id;
    this.#c.transition(s, VERIFYING);
    s.verifyRounds += 1;
    sessions.update(s);
    const round = s.verifyRounds;
    const dir = this.#c.dirOf(s);
    notifier.send(`${PFX}수정 완료 — 검증 ${round}회차 (${sessionRef(s)}): 빌드·정적검사 후 독립 리뷰어가 확인합니다. (수 분)`);

    // 1) 플랫폼 검사
    const changed = await git.changedFiles(dir);
    events.emit(id, INFO, `검증 ${round}회차 시작 — 변경 파일 ${changed.length}개`, changed.join('\n'));
    const aborted = () => this.#c.pr.abortRequested.has(id);
    const checks = gate.on(s.projectPath)
      ? await gate.runChecks(s, dir, aborted)
      : await verifier.runChecks(dir, s.projectPath, changed, aborted);
    for (const c of checks) {
      events.emit(
        id,
        c.ok || c.skipped ? INFO : ERROR,
        `[${checkStatus(c)}] ${c.name}${c.skipped ? '' : ` (${Math.floor(c.elapsedMs / 1000)}s)`}`,
        c.output,
      );
    }
    if (this.#c.pr.abortRequested.has(id)) {
      throw new Error('검증 중 중단 요청');
    }
    const checksOk = allOk(checks);

    // 2) 독립 리뷰어
    let verdict: Verdict = 'UNKNOWN';
    let reviewText = '';
    if (cfg.reviewer) {
      let desc = '';
      try {
        desc = (await github.issue(s.projectPath, s.issueNumber)).description;
      } catch {
        // 이슈 본문을 다시 읽지 못해도 리뷰는 한다
      }
      const hasDocs = await this.#c.d.docs.prepare(s, dir);
      const prompt = verifier.reviewerPrompt(
        s,
        desc,
        await git.diff(dir, 20_000),
        checks,
        round,
        hasDocs,
        this.#c.d.projects.conventions(s.projectPath) !== '',
        await detectLibraries(dir),
      );
      const reviewerSession = this.#c.newId();
      this.#c.reviewerSessions.set(id, reviewerSession);
      const models = this.#c.d.models();
      events.emit(id, CLAUDE, `▶ 독립 리뷰 시작 (${models.verifyModel}/${models.verifyEffort}, 새 세션)`, prompt);
      let r: RunResult | null = null;
      try {
        r = await agent.run({
          cwd: dir,
          sessionId: reviewerSession,
          resume: false,
          allowedTools: cfg.tools,
          readDirs: this.#c.readDirs(id),
          systemAppend: prompts.systemPrompt(s),
          prompt,
          listener: (kind, message, detail) => {
            events.emit(id, kind, message, detail);
          },
          stage: 'VERIFY',
        });
      } catch (e) {
        if (e instanceof UsageLimitError) {
          notifier.notifyLimit(e); // 리뷰어는 생략하고(판정 없음) 플랫폼 검사 결과만으로 리뷰 대기로 올린다
          events.emit(id, ERROR, `독립 리뷰 생략: ${e.message} — 초기화 뒤 검증을 자동으로 다시 돌립니다`, errorText(e));
          this.#c.limitPaused.set(id, 'VERIFY');
          reviewText = `(리뷰어 실행 불가 — 사용량 한도 도달, 판정 없음. 초기화 ${usage.limitUntilText()})`;
        } else if (this.#c.pr.abortRequested.has(id)) {
          throw e; // 사용자가 중단해 리뷰어가 끝난 것 → 부르는 쪽이 중단으로 처리한다
        } else {
          // 리뷰어가 상한을 넘기거나 엔진 오류로 끝난 것: 끝난 수정을 버리지 않는다(여기서 던지면 세션이 실패로 닫히며
          // 작업트리째 지워진다). 판정 없이 플랫폼 검사 결과만으로 리뷰 대기로 올린다.
          events.emit(id, ERROR, `독립 리뷰 실패(판정 없이 진행): ${abbreviate(messageOf(e), 200)}`, errorText(e));
          reviewText = `(리뷰어 실행 실패 — 판정 없음) ${abbreviate(messageOf(e), 300)}`;
        }
      } finally {
        this.#c.reviewerSessions.delete(id);
      }
      if (r !== null) {
        events.emit(id, CLAUDE, doneLine('독립 리뷰', r, true), r.text);
        if (r.error) {
          if (this.#c.pr.abortRequested.has(id)) {
            throw new Error('검증 중 중단 요청');
          }
          reviewText = `(리뷰어 실행 오류 — 판정 없음) ${abbreviate(r.text, 300)}`;
        } else {
          reviewText = r.text;
          verdict = parseVerdict(r.text);
        }
      }
    }

    // 3) 종합
    const pass = checksOk && verdict !== 'FAIL';
    const report =
      `## 봇 검사\n${checks.length === 0 ? '(없음)' : checkReport(checks)}` +
      (cfg.reviewer ? `\n\n## 독립 리뷰${verdict === 'UNKNOWN' ? ' (판정 불명)' : ''}\n${reviewText}` : '');
    const head = `${pass ? '✅ 검증 통과' : VERIFY_FAILED} (${round}회차)`;
    s.verifyResult = `${head}\n\n${report}`;
    sessions.update(s);
    events.emit(id, pass ? INFO : ERROR, head + (checksOk ? '' : ' — 봇 검사 실패') + (verdict === 'FAIL' ? ' — 리뷰어 FAIL' : ''), report);

    if (pass) {
      if (checksOk && verdict === 'PASS' && this.#c.d.automation.autoReview()) {
        // 리뷰 확인 자동: 봇 검사 OK + 리뷰어 PASS 일 때만(판정 불명·리뷰어 꺼짐·검증 꺼짐은 사람이 본다)
        if (!anyCheckPassed(checks)) {
          // 봇 검사가 모두 건너뜀(빌드 명령 없음·실행 불가)이면 리뷰어 판정 하나로 올리지 않는다
          events.emit(id, INFO, '리뷰 확인 자동 건너뜀 — 봇 검사가 돌지 않음');
          await this.#c.fix.toReviewWait(s, `${head} — 봇 검사가 돌지 않아 자동으로 올리지 않았습니다`);
          return;
        }
        const held = checks.find((c) => c.hold === true);
        if (held !== undefined) {
          events.emit(id, INFO, `리뷰 확인 자동 건너뜀 — ${held.name}`, held.output);
          await this.#c.fix.toReviewWait(s, `${head} — 자동으로 올리지 않았습니다. ${held.output}`);
          return;
        }
        await this.#autoPush(s, head);
        return;
      }
      await this.#c.fix.toReviewWait(
        s,
        head + (verdict === 'UNKNOWN' && cfg.reviewer ? ' — 리뷰어 판정을 읽지 못해 봇 검사 결과만 반영' : ''),
      );
      return;
    }
    if (round <= cfg.maxRetries) {
      await this.#c.fix.fixAuto(s, report);
      return;
    }
    await this.#c.fix.toReviewWait(
      s,
      `${head} — 자동 재수정 상한(${cfg.maxRetries}회) 도달. 실패 내역을 보고 피드백을 주거나 중단해 주세요.`,
    );
  }

  /**
   * 리뷰 확인을 자동으로 넘긴다: 리뷰 확인 알림 대신 요약(변경 요약·검증·diff stat)을 보내고 바로 푸시·Draft PR.
   * 대기 상태를 거치지 않으므로 답변을 받지 않고 대기 세대도 오르지 않는다. 그 사이 온 중단은 여기와 `push` 가 본다.
   */
  async #autoPush(s: IssueSession, verifyLine: string): Promise<void> {
    const { git, events, notifier } = this.#c.d;
    const dir = this.#c.dirOf(s);
    const changed = await git.hasChanges(dir);
    const stat = changed ? (await git.diffStat(dir)).trim() : '';
    if (this.#c.pr.abortRequested.has(s.id)) {
      throw new Error('검증 뒤 중단 요청'); // 부르는 쪽의 fail 이 중단으로 처리한다
    }
    if (!changed) {
      // 올릴 변경이 없다(「검증」으로 다시 돌렸는데 작업트리가 비었다 등): 「바로 커밋·푸시」를 알리지 않고 사람이 본다
      events.emit(s.id, INFO, '리뷰 확인 자동 건너뜀 — 올릴 변경이 없음');
      await this.#c.fix.toReviewWait(s, `${verifyLine} — 올릴 변경이 없어 자동으로 올리지 않았습니다`);
      return;
    }
    if (await this.holdForMessage(s, verifyLine)) {
      return;
    }
    events.emit(s.id, REPLY, '자동 진행: 리뷰 확인 — 봇 검사 통과 · 리뷰어 PASS(설정 → 이슈 자동화)');
    notifier.send(
      `${PFX}수정 완료(자동 진행) ${sessionRef(s)}\n\n${s.changeSummary ?? ''}\n\n## 검증\n${verifyLine}` +
        `\n\n## git diff --stat\n${stat === '' ? '(변경 없음)' : stat}\n\n리뷰 확인 자동 — 바로 커밋·푸시하고 Draft PR을 올립니다.`,
    );
    await this.#c.push.push(s, verifyLine);
  }

  /** 자동으로 올리기 전에 전하지 못한 말이 있으면 리뷰 확인으로 돌린다(그 말이 피드백으로 이어진다). */
  async holdForMessage(s: IssueSession, verifyLine: string): Promise<boolean> {
    if (!this.#c.chat.waiting(s.id)) {
      return false;
    }
    await this.#c.fix.toReviewWait(s, `${verifyLine} — 작업 중에 보낸 말을 먼저 반영합니다`);
    return true;
  }
}
