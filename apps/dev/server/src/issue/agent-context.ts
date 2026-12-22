import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';
import { sleep } from '@forgestead/agent-core/platform/sleep.ts';

import type { RunResult } from '../agent/coding-agent.ts';
import type { IssueConfig } from '../config/issue.ts';
import { errorText } from '../ops/alerts.ts';
import { AgentAbort } from './agent-abort.ts';
import { AgentAnalyze } from './agent-analyze.ts';
import { AgentCommand } from './agent-command.ts';
import type { IssueAgentDeps } from './agent-deps.ts';
import { AgentFix } from './agent-fix.ts';
import { AgentIntake } from './agent-intake.ts';
import { AgentPush } from './agent-push.ts';
import { AgentReply } from './agent-reply.ts';
import { AgentSchedule } from './agent-schedule.ts';
import { AgentVerify } from './agent-verify.ts';
import { AgentView } from './agent-view.ts';
import { CLAUDE, INFO, STATE } from './event-bus.ts';
import { type Issue, isTrustedAssociation } from './github-client.ts';
import type { WaitTarget } from './notifier.ts';
import { PrContext, type PrHost } from './pr-context.ts';
import { doneLine } from './pr-shared.ts';
import { FINISHED, holdsSlot, type IssueSession, sessionRef, WAITING } from './session.ts';
import { SessionChat } from './session-chat.ts';
import { WorkQueue } from './work-queue.ts';

/** 이슈 에이전트 부품이 함께 쓰는 의존, 메모리 상태, 상태 전이. 서비스가 하나 만들고, 부품은 이것을 거쳐 서로를 부른다. */
export class AgentContext {
  readonly d: IssueAgentDeps;
  readonly config: IssueConfig;
  readonly queue: WorkQueue;
  readonly concurrency: number;
  readonly now: () => number;
  readonly newId: () => string;
  /** PR 단계(CI_WAIT 부터 병합까지)의 부품과 그들이 함께 쓰는 메모리 상태(중단 표시 포함). */
  readonly pr: PrContext;
  /** 작업 중 대화(3.10.0). */
  readonly chat: SessionChat;
  /** 세션의 본 에이전트 세션과 따로 도는 보조 세션(검증의 리뷰어, 푸시 전 요약 생성)의 id. 중단 때 함께 끝낸다. */
  readonly reviewerSessions = new Map<number, string>();
  /**
   * 사용량 한도로 멈춰 리뷰 대기에 둔 세션 → 리셋 뒤 자동으로 이을 일(`FIX` = 수정 이어서, `VERIFY` = 검증 다시).
   * 다시 띄우면 비워지므로 그때는 사람이 잇는다.
   */
  readonly limitPaused = new Map<number, 'FIX' | 'VERIFY'>();
  prefetchBusy = false;
  /** 지금 선분석 안에 있는 세션 — 선분석 중단 표시를 남겨도 되는지(끝나는 쪽이 지울 것인지)를 가린다. */
  readonly preAnalyzing = new Set<number>();
  /**
   * 세션별 「확인 대기 세대」: 대기 상태(DESIGN_WAIT·REVIEW_WAIT·MERGE_WAIT)에 들어갈 때마다 1 올라간다. 답변은 접수할 때 세대를 붙잡고
   * `handleReply` 가 비교한다 — 「피드백」 처리가 끝나 같은 대기 상태로 돌아왔을 때, 그 전에 접수된 「진행」이 사용자가 보지 못한
   * 새 결과를 승인하는 것을 막는다(상태 이름만으로는 구분되지 않는다). 메모리에만 둔다: 다시 띄우면 처리 중이던 답변도 함께 사라지고,
   * 그 뒤에 접수되는 답변은 그때의 값을 붙잡는다.
   */
  readonly waitGenerations = new Map<number, number>();

  readonly intake: AgentIntake;
  readonly schedule: AgentSchedule;
  readonly analyze: AgentAnalyze;
  readonly fix: AgentFix;
  readonly verify: AgentVerify;
  readonly push: AgentPush;
  readonly reply: AgentReply;
  readonly command: AgentCommand;
  readonly abort: AgentAbort;
  readonly view: AgentView;

  constructor(deps: IssueAgentDeps) {
    this.d = deps;
    this.config = deps.config;
    this.concurrency = deps.config.concurrency;
    this.queue = new WorkQueue(this.concurrency);
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.intake = new AgentIntake(this);
    this.schedule = new AgentSchedule(this);
    this.analyze = new AgentAnalyze(this);
    this.fix = new AgentFix(this);
    this.verify = new AgentVerify(this);
    this.push = new AgentPush(this);
    this.reply = new AgentReply(this);
    this.command = new AgentCommand(this);
    this.abort = new AgentAbort(this);
    this.view = new AgentView(this);
    const host: PrHost = {
      transition: (s, state) => this.transition(s, state),
      startNextIfIdle: () => this.schedule.startNextIfIdle(),
      cleanup: (s) => this.cleanup(s),
      notifyWait: (s, text, extra) => this.notifyWait(s, text, extra),
      waitGeneration: (id) => this.waitGeneration(id),
      dashboardUrl: (s) => this.dashboardUrl(s),
      agentName: () => this.agentName(),
      prAutomationOn: () => this.prAutomationOn(),
      handleReply: (...args) => this.reply.handleReply(...args),
      runAgent: (...args) => this.runAgent(...args),
      abort: (id, reason) => this.abort.abort(id, reason),
      hasUnreadMessage: (id) => this.chat.waiting(id),
      canStartAgent: () => !this.d.usage.isLimited() && this.concurrency - this.activeCount() > 0,
    };
    this.pr = new PrContext({ deps, queue: this.queue, now: this.now, newId: this.newId, sleep: deps.sleep ?? sleep, host });
    this.chat = new SessionChat({
      enabled: deps.config.enabled,
      messages: deps.messages,
      sessions: deps.sessions,
      events: deps.events,
      agent: deps.agent,
      queue: this.queue,
      usage: deps.usage,
      abortRequested: this.pr.abortRequested,
      feedback: (s, text) => this.reply.handleReply(s.id, text, s.state, this.waitGeneration(s.id), null, true),
    });
  }

  /** 상태 전이 + DB 저장 + STATE 이벤트(화면의 단계 표시·타임라인의 원천). */
  transition(s: IssueSession, state: string): void {
    const from = s.state;
    if (WAITING.includes(state)) {
      // 상태를 저장하기 전에 올린다 — 새 대기 상태를 본 답변은 새 세대를 본다(병합 대기도 — §1-4)
      this.waitGenerations.set(s.id, this.waitGeneration(s.id) + 1);
    }
    s.state = state;
    this.d.sessions.update(s);
    this.d.events.emit(s.id, STATE, `${from} → ${state}`, state);
    if (FINISHED.includes(state)) {
      this.chat.finish(s.id);
    } else {
      this.chat.entered(s);
    }
  }

  /** 대기 상태로 바꾼다. 답변은 도착하는 순간 `deliverReply`·`injectReply` 가 전달한다. */
  toWait(s: IssueSession, state: string): void {
    this.transition(s, state);
    this.schedule.prefetchIfPossible(); // 사용자 확인을 기다리는 동안 다음 이슈를 미리 분석한다
  }

  /**
   * 확인 대기 알림: 지금 대기 상태·세대를 실어 보낸다(메신저가 버튼을 그릴 수 있으면 답변 버튼이 붙는다).
   * `extra`: 병합 대기의 head·대상 브랜치·막힘(메신저 병합 확인 글·버튼).
   */
  notifyWait(s: IssueSession, text: string, extra: Pick<WaitTarget, 'sha' | 'base' | 'blocked'> = {}): void {
    this.d.notifier.sendWait(text, {
      sessionId: s.id,
      ref: sessionRef(s),
      state: s.state,
      generation: this.waitGeneration(s.id),
      ...extra,
    });
  }

  waitGeneration(id: number): number {
    return this.waitGenerations.get(id) ?? 0;
  }

  /** 세션 작업트리를 치운다. 실패해도 상태 전이를 막지 않는다. */
  async cleanup(s: Pick<IssueSession, 'projectPath' | 'issueNumber'>): Promise<void> {
    try {
      await this.d.git.cleanup(s.projectPath, s.issueNumber);
    } catch (e) {
      log.warn(`작업트리 정리 실패 ${sessionRef(s)}: ${errorText(e)}`);
    }
  }

  /** 에이전트 실행을 감싸 시작·종료·도구 활동을 이벤트로 남긴다. */
  async runAgent(
    s: IssueSession,
    label: string,
    resume: boolean,
    tools: readonly string[],
    prompt: string,
    fixStage: boolean,
  ): Promise<RunResult> {
    const { events, agent, prompts, refs } = this.d;
    const id = s.id;
    const sessionId = s.claudeSessionId;
    if (sessionId === null) {
      throw new Error('에이전트 세션이 없습니다(분석부터 다시 시작해야 합니다)');
    }
    const models = this.d.models();
    const modelLabel = fixStage ? `${models.devModel}/${models.devEffort}` : `${models.designModel}/${models.designEffort}`;
    events.emit(id, CLAUDE, `▶ ${label} 시작 (${modelLabel}${resume ? ', 세션 이어서' : ', 새 세션'})`, prompt);
    let r: RunResult;
    try {
      r = await this.chat.run(
        id,
        {
          cwd: this.dirOf(s),
          sessionId,
          resume,
          allowedTools: tools,
          // 작업 디렉터리 밖에서 읽을 수 있는 곳은 참고 저장소뿐이다(3.8.2)
          readDirs: refs.referenceDirs(id),
          systemAppend: prompts.systemPrompt(s),
          prompt,
          listener: (kind, message, detail) => {
            events.emit(id, kind, message, detail);
            this.killIfAbortRequested(id, sessionId);
          },
          stage: fixStage ? 'FIX' : 'ANALYZE',
        },
        (request) => agent.run(request),
      );
    } finally {
      await refs.guardReferences(id); // 상한·실패로 끝나도 참고 저장소는 되돌린다
    }
    events.emit(id, CLAUDE, doneLine(label, r, true), r.text);
    return r;
  }

  /**
   * 중단 요청이 프로세스가 뜨기 전(끝낼 프로세스가 아직 없을 때)에 왔다면, 프로세스가 뜬 뒤 첫 활동에서 바로 끝낸다.
   */
  killIfAbortRequested(id: number, agentSessionId: string): void {
    if (this.pr.abortRequested.has(id) && this.d.agent.kill(agentSessionId)) {
      this.d.events.emit(id, INFO, '중단 요청 — 뒤늦게 뜬 Claude 프로세스 종료');
    }
  }

  /** 분석 도중 저장: DB 상태가 메모리와 같을 때만 쓴다. 다르면(대기열 즉시 중단 등) 덮어쓰지 않고 예외로 분석을 끝낸다. */
  saveIfStateUnchanged(s: IssueSession): void {
    if (!this.d.sessions.updateIf(s, s.state)) {
      throw new Error('세션 상태가 바뀌어 분석을 멈춥니다(중단됨)');
    }
  }

  /**
   * 이슈 본문 작성자가 저장소 쓰기 관계(OWNER·MEMBER·COLLABORATOR)가 아니면 사유를, 처리해도 되면 null 을 돌려준다.
   * 이슈 본문은 에이전트 프롬프트로 들어가는 외부 입력이라 기본으로 확인한다(`GITHUB_TRUSTED_AUTHORS_ONLY=false` 로 끌 수 있다).
   */
  untrustedReason(is: Issue): string | null {
    if (!this.d.github.requiresTrustedAuthor() || isTrustedAssociation(is.authorAssociation)) {
      return null;
    }
    const association = is.authorAssociation.trim() === '' ? '알 수 없음' : is.authorAssociation;
    return `작성자 ${is.author} 의 저장소 관계(${association})가 OWNER/MEMBER/COLLABORATOR 가 아닙니다(github.trusted-authors-only)`;
  }

  /**
   * 이 세션이 갈라질(그리고 PR 을 올릴) 브랜치: hotfix 는 배포 브랜치,
   * 그 밖은 세션을 시작할 때 정한 기준(없으면 지금의 개발 브랜치).
   */
  async plannedBase(s: IssueSession): Promise<string> {
    if (s.workType === 'hotfix') {
      return this.d.projects.deployBranch(s.projectPath);
    }
    return s.baseBranch ?? this.d.projects.devBranch(s.projectPath);
  }

  /** 안내문에 쓸 기준 브랜치 — 저장소 조회가 실패해도 던지지 않는다(안내 때문에 세션이 실패로 닫히지 않게). */
  async baseLabel(s: IssueSession): Promise<string> {
    try {
      return await this.plannedBase(s);
    } catch {
      return s.workType === 'hotfix' ? '배포 브랜치(확인 실패)' : (s.baseBranch ?? '개발 브랜치(확인 실패)');
    }
  }

  /** 세션 작업 디렉터리. worktree 를 쓰기 전에 기준 clone 에서 분석된 옛 세션은 기준 clone 으로 본다. */
  dirOf(s: IssueSession): string {
    const { git } = this.d;
    const dir = git.sessionDir(s.projectPath, s.issueNumber);
    if (existsSync(join(dir, '.git'))) {
      return dir;
    }
    const base = git.repoDir(s.projectPath);
    return isDirectory(join(base, '.git')) && s.claudeSessionId !== null ? base : dir;
  }

  dashboardUrl(s: IssueSession): string {
    return `http://localhost:${this.d.port}/agent#s=${s.id}`;
  }

  /** PR 본문·이슈 코멘트 서명에 쓰는 에이전트 이름 — 커밋 작성자(`ISSUE_GIT_USER_NAME`)와 같게. */
  agentName(): string {
    const name = this.config.gitUserName.trim();
    return name === '' ? 'dev-agent' : name;
  }

  /** 칸을 차지하는 세션 수(§1-2 — CI_WAIT·MERGE_WAIT 는 빼고). */
  activeCount(): number {
    return this.d.sessions.findActiveAll().filter(holdsSlot).length;
  }

  /** PR 뒤 자동화가 지금 적용되는가(설정 + `ISSUE_CREATE_PR`). */
  prAutomationOn(): boolean {
    return this.config.createPr && this.d.automation.prAutomation();
  }
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
