import { log } from '@forgestead/agent-core/log.ts';

import { inputTotal, isSessionMissing, type Overrides, type RunResult, tokensText, UsageLimitError } from '../agent/coding-agent.ts';
import { CLAUDE, ERROR, GIT, INFO, STATE } from '../issue/event-bus.ts';
import { parseVerdict } from '../issue/verify-report.ts';
import {
  ABORTED,
  DONE,
  eventId,
  FAILED,
  isIssueDraft,
  isPlanDraft,
  KIND_CONVENTIONS,
  NEW,
  projectList,
  type ResearchJob,
  RUNNING,
} from './job.ts';
import {
  conventionsPrompt,
  firstPrompt,
  followupPrompt,
  issueDraftPrompt,
  planPrompt,
  type Ref,
  refsNote,
  reviseConventionsPrompt,
  reviseIssuePrompt,
  revisePlanPrompt,
  revisePrompt,
  systemPrompt,
  verifierPrompt,
  verifierSystem,
} from './prompts.ts';
import type { ResearchContext } from './service-context.ts';
import { messageOf } from './service-shared.ts';
import { abbreviate, section, splitEntry } from './texts.ts';

/** 질의 하나의 실행: 답 만들기, 검증과 고쳐 쓰기. */
export class ResearchRun {
  readonly #c: ResearchContext;

  constructor(c: ResearchContext) {
    this.#c = c;
  }

  /** 질의 하나를 돌린다. 돌려주는 값: 대기열의 다음 것을 바로 이어서 볼지(한도로 되돌렸으면 false — 주기 작업이 다시 본다). */
  async run(j: ResearchJob): Promise<boolean> {
    const { jobs, events, projects, git, agent, attachments, config, issue, usage } = this.#c.d;
    const eid = eventId(j.id);
    const aborted = () => this.#c.abortRequested.has(j.id);
    if (aborted()) {
      this.#c.finish(j, ABORTED, null, '사용자 중단(시작 전)');
      return true;
    }
    const resume = j.parentId !== null;
    let sid = resume && j.claudeSessionId !== null ? j.claudeSessionId : this.#c.newId();
    // 여기까지 `await` 가 없다: 대기열에서 집은 질의가 RUNNING 이 되기 전에는 중단이 끼어들 수 없다
    j.state = RUNNING;
    j.startedAt = new Date(this.#c.now());
    j.claudeSessionId = sid;
    jobs.update(j);
    events.emit(eid, STATE, 'NEW → RUNNING', RUNNING);
    const refs: Ref[] = [];
    try {
      for (const item of projectList(j.projects)) {
        const entry = splitEntry(item); // 경로 + (선택) 브랜치. 브랜치가 없으면 기본 브랜치
        const p = await projects.project(entry.path);
        const branch = entry.branch ?? p.defaultBranch;
        const dir = await git.prepareReference(p.path, p.httpUrl, branch);
        refs.push({ path: p.path, branch, dir });
        events.emit(eid, GIT, `저장소 준비(읽기 전용): ${p.path} @${branch} → ${dir}`);
      }
      if (aborted()) {
        this.#c.finish(j, ABORTED, null, '사용자 중단');
        return true;
      }
      const cwd = refs[0]!.dir;
      const sys = systemPrompt(refs);
      const asked = j.question + attachments.promptNote(j); // 첨부 이미지가 있으면 경로 안내를 덧붙인다
      const prompt = promptOf(j, asked, resume);
      const overrides: Overrides = {
        model: j.model,
        effort: j.effort,
        timeoutMs: config.timeoutMs,
        maxTurns: config.maxTurns,
        source: 'research',
      };
      events.emit(
        eid,
        CLAUDE,
        `▶ 질의 ${resume ? '이어서 ' : ''}시작 (${j.model}/${j.effort}, 상한 ${Math.floor(config.timeoutMs / 60_000)}분/${config.maxTurns}턴)`,
        prompt,
      );
      const run = (sessionId: string, again: boolean, text: string) =>
        agent.run({
          cwd,
          sessionId,
          resume: again,
          allowedTools: issue.analyzeTools,
          readDirs: this.#c.readDirs(j, refs),
          systemAppend: sys,
          prompt: text,
          listener: (kind, message, detail) => {
            events.emit(eid, kind, message, detail);
          },
          stage: 'ANALYZE',
          overrides,
        });
      let r: RunResult;
      try {
        r = await run(sid, resume, prompt);
      } catch (e) {
        if (!resume || aborted() || !isSessionMissing(e)) {
          throw e;
        }
        // 이어 쓸 세션이 없다(첫 질문이 Claude 에 닿기 전에 끝났거나 세션 파일이 정리됐다): 새 세션으로 처음부터 묻고,
        // 스레드의 다음 질문이 이 세션을 잇도록 첫 질문에도 적는다
        sid = this.#c.newId();
        j.claudeSessionId = sid;
        jobs.update(j);
        const root = jobs.find(j.rootId);
        if (root !== null) {
          root.claudeSessionId = sid;
          jobs.update(root);
        }
        events.emit(eid, INFO, '이전 대화 세션을 찾지 못해 새 세션으로 시작합니다(앞선 대화 맥락 없음)');
        r = await run(sid, false, promptOf(j, asked, false));
      }
      await this.#c.guard(refs, eid);
      if (aborted()) {
        this.#c.finish(j, ABORTED, null, '사용자 중단');
        return true;
      }
      j.turns = r.turns;
      j.inputTokens = inputTotal(r);
      j.outputTokens = r.outputTokens;
      j.elapsedMs = r.elapsedMs;
      events.emit(
        eid,
        CLAUDE,
        `■ 질의 완료 · ${r.turns}턴 · ${tokensText(r)} · ${Math.floor(r.elapsedMs / 1000)}s${r.error ? ' · 오류' : ''}`,
        r.text,
      );
      if (r.error) {
        this.#c.finish(j, FAILED, null, `Claude 오류: ${abbreviate(r.text, 400)}`);
        return true;
      }
      let text = r.text.trim();
      if (j.verify) {
        text = await this.#verifyAndRevise(j, refs, cwd, sid, sys, overrides, text);
        if (aborted()) {
          this.#c.finish(j, ABORTED, null, '사용자 중단');
          return true;
        }
      }
      if (text.length > config.maxResultChars) {
        text = `${text.slice(0, config.maxResultChars)}\n\n…(결과가 길어 ${config.maxResultChars}자에서 잘랐습니다)`;
      }
      this.#c.finish(j, DONE, text, null);
      return true;
    } catch (e) {
      await this.#c.guard(refs, eid);
      if (aborted()) {
        this.#c.finish(j, ABORTED, null, '사용자 중단');
        return true;
      }
      if (e instanceof UsageLimitError) {
        // 한도: 질문을 대기열에 되돌려 풀린 뒤 다시 시작한다(첫 질문이면 세션을 새로 시작해도 된다)
        j.state = NEW;
        j.lastError = e.message;
        j.startedAt = null;
        jobs.update(j);
        events.emit(eid, STATE, `RUNNING → NEW (사용량 한도, 초기화 ${usage.limitUntilText()} 뒤 자동 재시작)`, NEW);
        log.warn(`질의 #${j.id} 사용량 한도로 보류: ${e.message}`);
        return false;
      }
      log.warn(`질의 #${j.id} 실패: ${String(e)}`);
      this.#c.finish(j, FAILED, null, abbreviate(e instanceof Error ? e.message : String(e), 500));
      return true;
    }
  }

  /**
   * 2차 검증: 독립 검증자(새 세션, 「테스트」 모델, 읽기 전용)가 문서를 소스와 대조해 PASS/FAIL 을 낸다.
   * FAIL 이면 지적을 작성 세션에 돌려보내 한 번 고친다(작성자는 지적을 다시 확인해 맞는 것만 반영한다).
   * 검증 자체가 실패해도 원 문서는 살린다. 돌려주는 값은 최종 문서이고, 검증 결과는 `verifyState`(PASS/FIXED/FAIL/SKIPPED)·`verifyMd` 에 남는다.
   */
  async #verifyAndRevise(
    j: ResearchJob,
    refs: readonly Ref[],
    cwd: string,
    sid: string,
    sys: string,
    overrides: Overrides,
    document: string,
  ): Promise<string> {
    const { events, agent, attachments, config, issue } = this.#c.d;
    const eid = eventId(j.id);
    const listener = (kind: string, message: string, detail: string | null) => {
      events.emit(eid, kind, message, detail);
    };
    const m = this.#c.d.models();
    const verifierOverrides: Overrides = {
      model: m.verifyModel,
      effort: m.verifyEffort,
      timeoutMs: config.timeoutMs,
      maxTurns: config.maxTurns,
      source: 'research',
    };
    let v: RunResult;
    const verifierSession = this.#c.newId();
    this.#c.sideSessions.set(j.id, verifierSession);
    try {
      const prompt = verifierPrompt(j.question + attachments.promptNote(j), document);
      events.emit(eid, CLAUDE, `▶ 2차 검증 시작 (${m.verifyModel}/${m.verifyEffort}, 독립 세션)`, prompt);
      v = await agent.run({
        cwd,
        sessionId: verifierSession,
        resume: false,
        allowedTools: issue.analyzeTools,
        readDirs: this.#c.readDirs(j, refs),
        systemAppend: verifierSystem() + refsNote(refs),
        prompt,
        listener,
        stage: 'ANALYZE',
        overrides: verifierOverrides,
      });
      await this.#c.guard(refs, eid);
      addCost(j, v);
    } catch (e) {
      await this.#c.guard(refs, eid);
      j.verifyState = 'SKIPPED';
      j.verifyMd = `검증을 실행하지 못했습니다: ${abbreviate(messageOf(e), 300)}`;
      events.emit(eid, ERROR, `2차 검증 실행 실패(문서는 그대로 제공): ${abbreviate(messageOf(e), 200)}`);
      return document;
    } finally {
      this.#c.sideSessions.delete(j.id);
    }
    const verdict = v.error ? 'UNKNOWN' : parseVerdict(v.text);
    events.emit(eid, CLAUDE, `■ 2차 검증 완료 · ${verdict} · ${v.turns}턴 · ${tokensText(v)} · ${Math.floor(v.elapsedMs / 1000)}s`, v.text);
    j.verifyMd = v.text;
    if (verdict === 'PASS') {
      j.verifyState = 'PASS';
      return document;
    }
    if (verdict === 'UNKNOWN') {
      j.verifyState = 'SKIPPED';
      return document;
    }
    if (this.#c.abortRequested.has(j.id)) {
      return document; // 중단됐으면 고치는 세션을 띄우지 않는다(부르는 쪽이 중단으로 닫는다)
    }
    const problems = section(v.text, '문제').trim() === '' ? v.text : section(v.text, '문제');
    try {
      const prompt = isPlanDraft(j)
        ? revisePlanPrompt(problems)
        : isIssueDraft(j)
          ? reviseIssuePrompt(problems)
          : j.kind === KIND_CONVENTIONS
            ? reviseConventionsPrompt(problems)
            : revisePrompt(problems);
      events.emit(eid, CLAUDE, `▶ 검증 지적 반영 시작 (${j.model}/${j.effort}, 작성 세션 이어서)`, prompt);
      const r2 = await agent.run({
        cwd,
        sessionId: sid,
        resume: true,
        allowedTools: issue.analyzeTools,
        readDirs: this.#c.readDirs(j, refs),
        systemAppend: sys,
        prompt,
        listener,
        stage: 'ANALYZE',
        overrides,
      });
      await this.#c.guard(refs, eid);
      addCost(j, r2);
      events.emit(
        eid,
        CLAUDE,
        `■ 검증 지적 반영 완료 · ${r2.turns}턴 · ${tokensText(r2)} · ${Math.floor(r2.elapsedMs / 1000)}s${r2.error ? ' · 오류' : ''}`,
        r2.text,
      );
      if (!r2.error && r2.text.trim() !== '') {
        j.verifyState = 'FIXED';
        return r2.text.trim();
      }
    } catch (e) {
      await this.#c.guard(refs, eid);
      events.emit(eid, ERROR, `검증 지적 반영 실패(원 문서 제공): ${abbreviate(messageOf(e), 200)}`);
    }
    j.verifyState = 'FAIL';
    return document;
  }
}

function promptOf(j: ResearchJob, asked: string, resume: boolean): string {
  if (isPlanDraft(j)) {
    return planPrompt(asked, resume);
  }
  if (isIssueDraft(j)) {
    return issueDraftPrompt(asked, resume);
  }
  if (j.kind === KIND_CONVENTIONS) {
    return conventionsPrompt(asked, resume);
  }
  return resume ? followupPrompt(asked) : firstPrompt(asked);
}

function addCost(j: ResearchJob, r: RunResult): void {
  j.turns += r.turns;
  j.inputTokens += inputTotal(r);
  j.outputTokens += r.outputTokens;
  j.elapsedMs += r.elapsedMs;
}
