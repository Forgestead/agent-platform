import { log } from '@forgestead/agent-core/log.ts';

import { type RunResult, UsageLimitError } from '../agent/coding-agent.ts';
import { errorText } from '../ops/alerts.ts';
import { detectStacks } from '../skill/stacks.ts';
import type { AgentContext } from './agent-context.ts';
import { ERROR, GIT, INFO, REPLY, STATE } from './event-bus.ts';
import { messageOf, PFX } from './pr-shared.ts';
import { ABORTED, ANALYZING, DESIGN_WAIT, FIXING, type IssueSession, NEW, PREPARING, READY, sessionRef } from './session.ts';
import { abbreviate, askDesign, designNeedsNoConfirm, feedbackTypeLine, parseWorkType, withoutGlance } from './texts.ts';

/** 분석과 설계: 원인 분석, 선분석, 설계안 보여 주기, 피드백으로 다시 설계. */
export class AgentAnalyze {
  readonly #c: AgentContext;

  constructor(c: AgentContext) {
    this.#c = c;
  }

  async analyze(id: number): Promise<void> {
    const { sessions, events, notifier } = this.#c.d;
    const s = sessions.find(id);
    if (s === null || s.state !== ANALYZING) {
      return; // 선점(NEW→ANALYZING) 뒤 그 사이에 중단됐다
    }
    events.emit(id, STATE, `${NEW} → ${ANALYZING}`, ANALYZING);
    notifier.send(`${PFX}분석 시작: ${sessionRef(s)} — ${s.issueTitle}\n소스를 받아 원인/설계를 정리합니다. (수 분 소요)`);
    // 설계 확인 자동일 때 보낼 안내(「바로 수정을 시작합니다」). 중단되지 않은 것을 확인한 뒤에 보낸다
    let autoText: string | null = null;
    try {
      const r = await this.#analyzeCore(s, '분석');
      s.designText = r.text;
      if (this.#autoDesign(s, r.text)) {
        // 설계 확인 자동: 기다리는 상태(DESIGN_WAIT)를 거치지 않는다 — 설계안은 알리기만 하고(답변 버튼 없음) 바로 수정한다.
        // 대기 세대도 오르지 않는다(답변을 받는 상태가 아니다)
        this.#c.saveIfStateUnchanged(s);
        autoText = await this.#designMessage(s, r.text, true);
      } else {
        s.designCheck = this.#clearDesign(s, r.text) ? 'clear' : null;
        this.#c.toWait(s, DESIGN_WAIT);
        this.#c.notifyWait(await this.#designMessage(s, r.text));
      }
    } catch (e) {
      if (e instanceof UsageLimitError) {
        // 한도: 실패가 아니라 큐로 되돌려 리셋 뒤 다시 분석한다
        notifier.notifyLimit(e);
        events.emit(id, ERROR, `${e.message} — 큐(NEW)로 되돌립니다. 초기화 후 자동 재시작`, errorText(e));
        this.#c.chat.replay(id);
        this.#c.transition(s, NEW);
        return;
      }
      await this.#c.abort.fail(s, '분석 단계', e);
      return;
    }
    if (autoText !== null) {
      // 분석·안내를 만드는 동안(await) DB 의 상태가 바뀌었거나 중단을 눌렀으면 「바로 수정을 시작합니다」를 보내지 않는다 —
      // 중단된 세션이 수정을 시작한다는 안내와 중단 안내를 함께 받지 않게
      if (sessions.find(id)?.state !== ANALYZING) {
        return;
      }
      if (this.#c.pr.abortRequested.has(id)) {
        await this.#c.abort.abort(id, '사용자 요청');
        return;
      }
      notifier.send(autoText);
      await this.#proceedDesignAuto(s);
    }
  }

  /**
   * 선분석. 성공하면 READY, 실패하면 FAILED(알림).
   * 돌려주는 값: 중단되어 끝났으면 true(부르는 쪽이 다음 선분석을 건다). 선점했으면 끝날 때 이 세션의 중단 표시를 지운다.
   */
  async preAnalyze(id: number): Promise<boolean> {
    const { sessions } = this.#c.d;
    this.#c.preAnalyzing.add(id); // 선점 전에 등록 — 중단 표시를 남겨도 되는지의 기준
    let claimed = false;
    try {
      if (sessions.findReady() !== null || sessions.findPreparing() !== null) {
        return false; // 선분석은 1건만 앞서 간다(넣은 때와 도는 때 사이의 변화를 다시 본다)
      }
      if (!sessions.claimState(id, NEW, PREPARING)) {
        return false;
      }
      claimed = true;
      return await this.#runPreAnalysis(id);
    } finally {
      this.#c.preAnalyzing.delete(id); // 먼저 등록 해제 → 그다음 표시 제거(#markPreAnalysisAbort 의 확인 순서와 맞물린다)
      if (claimed) {
        this.#c.pr.abortRequested.delete(id); // 남은 표시가 같은 id 의 수동 재시작을 막지 않게
      }
    }
  }

  async #runPreAnalysis(id: number): Promise<boolean> {
    const { sessions, events, notifier } = this.#c.d;
    const s = sessions.find(id);
    if (s === null) {
      return false;
    }
    events.emit(id, STATE, `${NEW} → ${PREPARING}`, PREPARING);
    log.info(`이슈 ${sessionRef(s)} 선분석 시작`);
    try {
      const r = await this.#analyzeCore(s, '선분석');
      s.designText = r.text;
      s.state = READY;
      if (!sessions.updateIf(s, PREPARING)) {
        // 그 사이 중단됐으면(ABORTED) 덮어쓰지 않는다
        log.info(`이슈 ${sessionRef(s)} 선분석 결과 폐기(상태가 PREPARING이 아님)`);
        await this.#c.cleanup(s);
        return true;
      }
      events.emit(id, STATE, `${PREPARING} → ${READY}`, READY);
      notifier.send(`${PFX}다음 이슈 선분석 완료: ${sessionRef(s)} — ${s.issueTitle}\n현재 건이 끝나면 바로 설계안을 보여드립니다.`);
    } catch (e) {
      const now = sessions.find(id);
      if (this.#c.pr.abortRequested.has(id) || now === null || now.state !== PREPARING) {
        log.info(`이슈 ${sessionRef(s)} 선분석 종료(중단됨): ${messageOf(e)}`);
        if (now !== null && now.state === ABORTED) {
          await this.#c.cleanup(s); // 즉시 중단이 정리한 뒤에 만들어진 작업트리가 남지 않게
        }
        return true; // 중단 정리는 #abortQueued(또는 abort)가 맡는다
      }
      if (e instanceof UsageLimitError) {
        notifier.notifyLimit(e);
        if (sessions.claimState(id, PREPARING, NEW)) {
          this.#c.chat.replay(id);
          events.emit(id, STATE, `${PREPARING} → ${NEW} (사용량 한도, 초기화 후 재시도)`, NEW);
        }
        return false;
      }
      s.state = PREPARING; // 실패 기록의 from 상태(위에서 READY 로 바꿔 둔 채 조건부 쓰기 전에 던졌을 수 있다)
      await this.#c.abort.fail(s, '선분석 단계', e);
      return false;
    }
    this.#c.schedule.startNextIfIdle(); // 자리가 비어 있으면 바로 보여 준다
    return false;
  }

  /** READY 세션을 사용자에게 보여 준다(DESIGN_WAIT). 설계 확인 자동이 맞으면 알리기만 하고 바로 수정한다. */
  async present(id: number): Promise<void> {
    const { sessions, events } = this.#c.d;
    const ready = sessions.find(id);
    if (ready !== null && ready.state === READY && this.#autoDesign(ready, ready.designText ?? '')) {
      await this.#presentAuto(id, await this.#designMessage(ready, ready.designText ?? '', true));
      return;
    }
    if (this.#c.activeCount() >= this.#c.concurrency || !sessions.claimState(id, READY, DESIGN_WAIT)) {
      return;
    }
    const s = sessions.find(id);
    if (s === null) {
      return;
    }
    s.state = READY; // 전이 기록의 from 상태
    s.designCheck = this.#clearDesign(s, s.designText ?? '') ? 'clear' : null;
    this.#c.toWait(s, DESIGN_WAIT);
    events.emit(id, INFO, '선분석 결과 제시 — 사용자 확인 대기');
    this.#c.notifyWait(await this.#designMessage(s, s.designText ?? ''));
    this.#c.schedule.prefetchIfPossible();
  }

  /**
   * 선분석 결과를 설계 확인 없이 수정으로 잇는다. 안내문은 먼저 만들어 왔다 — 자리를 잡은(READY → FIXING 조건부 쓰기) 뒤에는
   * 기다리지 않고 바로 수정으로 간다(그 사이 대기열 즉시 중단이 끼어들 틈이 없게).
   */
  async #presentAuto(id: number, text: string): Promise<void> {
    const { sessions, events, notifier } = this.#c.d;
    if (this.#c.activeCount() >= this.#c.concurrency || !sessions.claimState(id, READY, FIXING)) {
      return; // 자리가 없거나 그 사이 중단됐다
    }
    const s = sessions.find(id);
    if (s === null) {
      return;
    }
    s.state = READY; // 전이 기록의 from 상태(fix 가 READY → FIXING 으로 남긴다)
    events.emit(id, INFO, '선분석 결과 — 확인할 점이 없어 바로 수정합니다');
    notifier.send(text);
    this.#c.schedule.prefetchIfPossible();
    await this.#proceedDesignAuto(s);
  }

  /** 설계 확인 자동인지: 켜져 있고 hotfix 가 아니며 설계안의 「## 확인 필요」가 비었거나 「없음」. 재설계(reviseDesign)는 부르지 않는다. */
  #autoDesign(s: IssueSession, design: string): boolean {
    return this.#c.d.automation.autoDesign() && this.#clearDesign(s, design);
  }

  /** 설계 확인 자동의 대상이 되는 설계안인가(꺼져 있어도 본다. 추천의 기록이 쓴다). */
  #clearDesign(s: IssueSession, design: string): boolean {
    return s.workType !== 'hotfix' && designNeedsNoConfirm(design);
  }

  /** 설계 확인을 자동으로 넘긴다. 그 사이 중단을 눌렀으면 중단하고, 아니면 설계 승인과 같은 첫 수정을 한다. */
  async #proceedDesignAuto(s: IssueSession): Promise<void> {
    if (this.#c.pr.abortRequested.has(s.id)) {
      await this.#c.abort.abort(s.id, '사용자 요청');
      return;
    }
    this.#c.d.events.emit(s.id, REPLY, '자동 진행: 설계 확인 — 확인 필요 없음(설정 → 이슈 자동화)');
    try {
      await this.#c.fix.fix(s, null, null, true);
    } catch (e) {
      await this.#c.abort.fail(s, `${s.state} 단계`, e);
    }
  }

  /** 분석 공통: 세션 worktree 준비 → 이슈·코멘트 수집 → 에이전트 분석. */
  async #analyzeCore(s: IssueSession, label: string): Promise<RunResult> {
    const { projects, github, git, refs, events, prompts } = this.#c.d;
    const id = s.id;
    const p = await projects.project(s.projectPath);
    const is = await github.issue(p.path, s.issueNumber);
    const untrusted = this.#c.untrustedReason(is);
    if (untrusted !== null) {
      throw new Error(`신뢰할 수 없는 작성자의 이슈라 분석하지 않습니다: ${untrusted}`);
    }
    // 세션 기준 브랜치: 시작할 때 프로젝트의 개발 브랜치(설정, 없으면 기본 브랜치)로 정해 두고 끝까지 쓴다.
    // hotfix 는 유형이 정해진 뒤 수정 전에 배포 브랜치로 다시 받는다(fix). 한도로 되돌아와 다시 분석할 때는 정한 값을 그대로 쓴다
    const base = s.baseBranch ?? (await projects.devBranch(p.path));
    s.baseBranch = base;
    this.#c.saveIfStateUnchanged(s);
    events.emit(id, GIT, `소스 준비: fetch → origin/${base} 기준 세션 worktree 생성 (이슈 #${s.issueNumber})`);
    await git.prepare(p.path, p.httpUrl, base, s.issueNumber);
    await refs.ensureReferences(s, is.description);
    s.stacks = [...(await detectStacks(this.#c.dirOf(s)))].join(',');
    const notes = await this.#safeNotes(p.path, s.issueNumber);
    const sources = { docs: await this.#c.d.docs.prepare(s, this.#c.dirOf(s)), lookup: this.#c.d.lookup.on(p.path) };

    s.claudeSessionId = this.#c.newId();
    this.#c.saveIfStateUnchanged(s); // 도는 동안에도 DB 의 세션 id 로 실행 정보·중단이 찾을 수 있게 바로 저장한다
    if (this.#c.pr.abortRequested.has(id)) {
      throw new Error('중단 요청됨'); // 세션 id 를 저장하기 전에 온 중단 — 프로세스를 띄우지 않는다
    }
    const r = await this.#c.runAgent(s, label, false, this.#c.config.analyzeTools, prompts.analyzePrompt(is, notes, sources), false);
    if (r.error) {
      throw new Error(`${label} 실패: ${abbreviate(r.text, 300)}`);
    }
    await this.#applyWorkType(s, r.text, null); // 값만 정한다(저장 없음) — 저장은 아래 조건부 한 번뿐
    this.#c.saveIfStateUnchanged(s); // 끝난 사이 중단(ABORTED)됐으면 상태를 되살리지 않고 멈춘다
    return r;
  }

  /**
   * 분석·재설계 결과의 「## 작업 유형」으로 유형을 정한다. 사용자가 피드백으로 지정한 유형(`forcedType`)이 있으면 그것이 먼저다.
   * 세션 객체의 값만 바꾸고 저장하지 않는다 — 저장은 부르는 쪽이 한다(선분석은 조건부 저장, 상태를 되살리지 않게).
   */
  async #applyWorkType(s: IssueSession, design: string, forcedType: string | null): Promise<void> {
    const type = forcedType ?? parseWorkType(design, this.#c.config.prefixes) ?? s.workType ?? 'fix';
    s.workType = type;
    const base = await this.#c.baseLabel(s);
    this.#c.d.events.emit(
      s.id,
      INFO,
      `작업 유형 ${type} → 브랜치 ${this.#c.d.git.branchName(type, s.issueNumber)} (${base} 기준, PR → 같은 브랜치)`,
    );
  }

  /** 설계안 알림. `auto` 면 확인을 묻지 않고 바로 수정한다는 안내(설계 확인 자동). */
  async #designMessage(s: IssueSession, design: string, auto = false): Promise<string> {
    const head = `${PFX}${auto ? '설계안(자동 진행)' : '설계안'} ${sessionRef(s)} — ${s.issueTitle}\n${s.issueUrl}`;
    const tail = auto
      ? `확인할 점이 없어 바로 수정을 시작합니다(설정 → 이슈 자동화). 멈추려면 ${this.#c.dashboardUrl(s)}에서 「중단」.`
      : askDesign();
    return `${head}\n\n${withoutGlance(design)}\n\n${await this.#branchPlan(s, auto)}\n\n${tail}`;
  }

  /** 승인할 때 확인할 브랜치 계획(컨벤션). hotfix 는 배포 브랜치 기준과, 분석과 기준이 다르면 다시 받는다는 것을 적는다. */
  async #branchPlan(s: IssueSession, auto = false): Promise<string> {
    const branch = this.#c.d.git.branchName(s.workType ?? 'fix', s.issueNumber);
    const base = await this.#c.baseLabel(s);
    let out = `## 브랜치 계획\n${branch} ← ${base} 기준, PR → ${base}`;
    if (s.workType === 'hotfix') {
      out += `\nhotfix는 배포 브랜치(${base}) 기준으로 고칩니다.`;
      if (s.baseBranch !== null && s.baseBranch !== base) {
        out += ` 분석은 ${s.baseBranch} 코드로 했으니 수정 전에 작업트리를 origin/${base}로 다시 받습니다.`;
      }
    }
    if (!auto) {
      out += "\n유형을 바꾸려면 피드백으로 '작업 유형: refactor'처럼 알려 주세요.";
    }
    return out;
  }

  async reviseDesign(s: IssueSession, feedback: string): Promise<void> {
    const { notifier, sessions } = this.#c.d;
    s.feedbackRounds += 1;
    this.#c.transition(s, ANALYZING);
    notifier.send(`${PFX}피드백 반영해 설계를 다시 정리합니다…`);
    const hasSources = (await this.#c.d.docs.prepare(s, this.#c.dirOf(s))) || this.#c.d.lookup.on(s.projectPath);
    const r = await this.#c.runAgent(
      s,
      `설계 수정 ${s.feedbackRounds}`,
      true,
      this.#c.config.analyzeTools,
      `사용자 피드백:\n${feedback}\n\n피드백을 반영해 설계안을 수정하고, 같은 출력 형식(## 작업 유형 / ## 원인 / ## 수정 설계 / ## 영향/위험 / ## 검증 방법 / ${hasSources ? '## 근거 문서 / ' : ''}## 한눈에 / ## 확인 필요. '### ' 제목과 칸도 그대로)으로 전체를 다시 작성하세요. ` +
        "피드백이 질문이면 먼저 '## 답변' 절에 답한 뒤 설계안을 이어서 쓰세요. 코드는 아직 수정하지 마세요.",
      false,
    );
    if (r.error) {
      throw new Error(`설계 수정 실패: ${abbreviate(r.text, 300)}`);
    }
    s.designText = r.text;
    // 사용자가 피드백에서 "작업 유형: refactor" 처럼 직접 지정하면 그것이 먼저, 아니면 설계안
    const forced = parseWorkType(`## 작업 유형\n${feedbackTypeLine(feedback)}`, this.#c.config.prefixes);
    await this.#applyWorkType(s, r.text, forced);
    sessions.update(s);
    this.#c.toWait(s, DESIGN_WAIT);
    this.#c.notifyWait(
      `${PFX}설계안(수정 ${s.feedbackRounds}) ${sessionRef(s)}\n\n${withoutGlance(r.text)}\n\n${await this.#branchPlan(s)}\n\n${askDesign()}`,
    );
  }

  async #safeNotes(projectPath: string, issueNumber: number): Promise<string[]> {
    try {
      return await this.#c.d.github.issueNotes(projectPath, issueNumber, 30);
    } catch {
      return []; // 코멘트를 못 읽어도 분석은 한다
    }
  }
}
