import { log } from '@forgestead/agent-core/log.ts';

import { errorText } from '../ops/alerts.ts';
import type { AgentContext } from './agent-context.ts';
import { ERROR, INFO, STATE } from './event-bus.ts';
import { messageOf, PFX } from './pr-shared.ts';
import { ABORTED, FAILED, isActive, isPrStage, type IssueSession, NEW, PREPARING, READY, sessionRef } from './session.ts';
import { abbreviate } from './texts.ts';

/** 대기열 즉시 중단의 재시도 상한(NEW→PREPARING 선점 같은 겹침에서 새 상태로 다시 시도). */
const ABORT_QUEUED_ATTEMPTS = 3;

/** 중단과 실패 처리. */
export class AgentAbort {
  readonly #c: AgentContext;

  constructor(c: AgentContext) {
    this.#c = c;
  }

  /** 특정 세션 중단(화면). 활성·선분석·대기열 어느 상태든 된다. */
  async abortSession(id: number): Promise<string> {
    const s = this.#c.d.sessions.find(id);
    if (s === null) {
      return '세션을 찾을 수 없습니다.';
    }
    if (!isActive(s)) {
      return `${sessionRef(s)} 는 이미 종료된 세션입니다 (${s.state}).`;
    }
    return this.requestAbort(id, '사용자 요청(대시보드)');
  }

  /**
   * 중단 요청. 실행 중인 에이전트 프로세스는 바로 끝내고, 상태 전이는 작업 줄에서 한다:
   * 대기 중이면 줄의 `abort` 가 바로 돌고, 작업 중이면 에이전트의 실패를 `fail` 이 중단으로 읽는다.
   */
  async requestAbort(id: number, reason: string): Promise<string> {
    const { sessions, agent, events } = this.#c.d;
    let s = sessions.find(id);
    if (s === null || !isActive(s)) {
      return '진행 중인 이슈가 아닙니다.';
    }
    if (isPrStage(s)) {
      return this.#c.pr.wait.requestAbortPr(s, reason);
    }
    for (let attempt = 1; ; attempt++) {
      if (await this.#abortQueued(s, reason)) {
        return `${sessionRef(s)} 중단 요청을 접수했습니다.`; // 대기열은 줄을 기다리지 않고 바로 끝낸다
      }
      s = sessions.find(id); // 그 사이 상태가 바뀌었으면 최신 값으로 다시 본다
      if (s === null || !isActive(s)) {
        return '진행 중인 이슈가 아닙니다.';
      }
      if (!isQueuedState(s.state) || attempt >= ABORT_QUEUED_ATTEMPTS) {
        break; // 대기열이 아니게 됐다(선점되어 작업 중) — 작업 중 경로로
      }
    }
    this.#c.pr.abortRequested.add(id);
    let killed = s.claudeSessionId !== null && agent.kill(s.claudeSessionId);
    const reviewer = this.#c.reviewerSessions.get(id);
    if (reviewer !== undefined) {
      killed = agent.kill(reviewer) || killed;
    }
    if (killed) {
      events.emit(id, INFO, '중단 요청 — 실행 중인 Claude 프로세스 종료');
    }
    this.#c.queue.submitFor(id, () => this.abort(id, reason));
    return `${sessionRef(s)} 중단 요청을 접수했습니다.${killed ? ' (실행 중이던 작업을 종료합니다)' : ''}`;
  }

  /**
   * 대기열(NEW·PREPARING·READY) 세션을 바로 ABORTED 로 만든다(조건부 상태 바꾸기 — 선분석·제시와 겹쳐도 한쪽만 이긴다).
   * 상태가 그 사이 바뀌었으면 false(부르는 쪽이 작업 중 경로로 넘긴다). PREPARING 이면 선분석 프로세스도 끝낸다.
   */
  async #abortQueued(s: IssueSession, reason: string): Promise<boolean> {
    const { sessions, events, agent, notifier } = this.#c.d;
    const from = s.state;
    if (!isQueuedState(from)) {
      return false;
    }
    const id = s.id;
    const preparing = from === PREPARING;
    if (preparing) {
      this.#markPreAnalysisAbort(id); // 상태를 바꾸기 전에 표시 — 선분석의 실패·종료 분기가 중단으로 읽는다
    }
    if (!sessions.claimState(id, from, ABORTED)) {
      if (preparing) {
        this.#c.pr.abortRequested.delete(id); // 중단이 성립하지 않았다 — 표시를 남기지 않는다
      }
      return false;
    }
    events.emit(id, STATE, `${from} → ${ABORTED}`, ABORTED);
    this.#c.chat.finish(id);
    const cur = sessions.find(id);
    if (cur === null) {
      log.warn(`이슈 세션 ${id} 중단 직후 조회 실패 — 정리·알림 생략`);
      return true;
    }
    if (preparing && cur.claudeSessionId !== null && agent.kill(cur.claudeSessionId)) {
      events.emit(id, INFO, '중단 요청 — 실행 중인 선분석 Claude 프로세스 종료');
    }
    cur.lastError = reason;
    if (!sessions.updateIf(cur, ABORTED)) {
      log.warn(`이슈 세션 ${sessionRef(cur)} 중단 사유 저장 실패(상태가 ABORTED 가 아님)`);
      events.emit(id, INFO, '중단 사유 저장 생략 — 상태가 그 사이 바뀜');
    }
    await this.#c.cleanup(cur);
    events.emit(id, INFO, `중단 (${reason}) — 세션 작업트리 제거`);
    notifier.sendSelf(`${PFX}중단됨 ${sessionRef(cur)} (${reason}). 작업트리를 정리했습니다. 다시 시작: 이슈 ${sessionRef(cur)}`);
    this.#c.schedule.startNextIfIdle();
    return true;
  }

  /**
   * 선분석 중단 표시. 선분석이 실제로 돌고 있을 때만 남긴다(끝나는 쪽이 지운다) — 돌고 있지 않은데 남으면
   * 같은 id 의 수동 재시작을 막는다.
   */
  #markPreAnalysisAbort(id: number): void {
    if (this.#c.preAnalyzing.has(id)) {
      this.#c.pr.abortRequested.add(id);
    }
  }

  async abort(id: number, reason: string): Promise<void> {
    const { sessions, events, notifier } = this.#c.d;
    this.#c.pr.abortRequested.delete(id);
    const s = sessions.find(id);
    if (s === null || !isActive(s)) {
      return;
    }
    if (isPrStage(s)) {
      await this.#c.pr.wait.abortPr(s, reason); // 답 「중단」·PR 수정 중의 중단 요청이 여기로 온다
      return;
    }
    await this.#c.cleanup(s);
    s.lastError = reason;
    events.emit(s.id, INFO, `중단 (${reason}) — 세션 작업트리 제거`);
    this.#c.transition(s, ABORTED);
    notifier.sendSelf(`${PFX}중단됨 ${sessionRef(s)} (${reason}). 작업트리를 정리했습니다. 다시 시작: 이슈 ${sessionRef(s)}`);
    this.#c.schedule.startNextIfIdle();
  }

  async fail(s: IssueSession, stage: string, e: unknown): Promise<void> {
    const { events, notifier, alerts } = this.#c.d;
    if (this.#c.pr.abortRequested.has(s.id)) {
      // 사용자가 중단을 눌러 에이전트가 죽은 것 → 실패가 아니라 중단
      log.info(`이슈 세션 ${sessionRef(s)} ${stage} 중 사용자 중단`);
      await this.abort(s.id, '사용자 요청');
      return;
    }
    log.error(`이슈 세션 ${sessionRef(s)} ${stage} 실패: ${errorText(e)}`);
    s.lastError = `${stage}: ${abbreviate(messageOf(e), 500)}`;
    events.emit(s.id, ERROR, `${stage} 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
    this.#c.transition(s, FAILED);
    await this.#c.cleanup(s);
    notifier.sendSelf(`${PFX}실패 ${sessionRef(s)} (${stage})\n${abbreviate(messageOf(e), 600)}\n다시 시작: 이슈 ${sessionRef(s)}`);
    alerts.alert(`이슈 에이전트 ${sessionRef(s)} ${stage}`, e);
    this.#c.schedule.startNextIfIdle();
  }
}

function isQueuedState(state: string): boolean {
  return state === NEW || state === PREPARING || state === READY;
}
