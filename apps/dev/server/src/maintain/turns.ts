import { mkdirSync } from 'node:fs';

import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import {
  AgentTimeoutError,
  inputTotal,
  isSessionMissing,
  type Overrides,
  type RunResult,
  tokensText,
  UsageLimitError,
} from '../agent/coding-agent.ts';
import { CLAUDE, ERROR, INFO, STATE } from '../issue/event-bus.ts';
import { abbreviate, ABORTED, DONE, eventId, FAILED, isActive, type MaintainTurn, NEW, RUNNING, SOURCE } from './maintain.ts';
import { systemPrompt } from './prompts.ts';
import type { MaintainContext } from './service-context.ts';
import { messageOf } from './service-shared.ts';

export const MAX_QUESTION = 8000;

/** 관리 대화의 턴: 접수, 실행, 끝맺음, 중단. */
export class MaintainTurns {
  readonly #c: MaintainContext;

  constructor(c: MaintainContext) {
    this.#c = c;
  }

  /**
   * 기동 정리: 진행 중이던 요청을 실패로 닫는다(중간 상태를 알 수 없다). 저장소의 변경과 세션은 남아 있어 이어서 요청할 수 있다.
   * 꺼져 있어도 한다 — 남으면 켠 뒤에도 새 요청을 받지 못한다.
   */
  start(): void {
    const { store, events } = this.#c.d;
    for (const t of store.findActive()) {
      const started = t.state === RUNNING;
      t.state = FAILED;
      t.lastError = started
        ? '플랫폼 재시작으로 중단되었습니다. 변경하던 내용은 저장소에 남아 있으니 「이어서 진행해 줘」라고 보내면 같은 세션으로 계속합니다.'
        : '플랫폼 재시작으로 시작하지 못했습니다. 다시 보내 주세요.';
      t.finishedAt = new Date(this.#c.now());
      store.update(t);
      events.emit(eventId(t.id), ERROR, '플랫폼 재시작으로 중단됨');
    }
    if (this.#c.enabled) {
      log.info(`플랫폼 관리 활성: 저장소 ${this.#c.repo}`);
    } else {
      log.info(`플랫폼 관리 비활성: ${this.#c.reason}`);
    }
  }

  /**
   * 요청 접수. `threadId` 가 있으면 그 대화에 이어 붙인다(같은 세션). 저장소를 직접 고치므로 한 번에 한 요청만 받는다.
   * 받을 수 없으면 {@link InputError}(글을 그대로 사용자에게).
   */
  submit(question: string | null | undefined, threadId: number | null, model: string | null | undefined): MaintainTurn {
    const { store, events, usage } = this.#c.d;
    if (this.#c.repo === null) {
      throw new InputError(`플랫폼 관리를 쓸 수 없습니다: ${this.#c.reason}`);
    }
    const q = (question ?? '').trim();
    if (q === '') {
      throw new InputError('요청을 입력하세요.');
    }
    if (q.length > MAX_QUESTION) {
      throw new InputError(`요청이 너무 깁니다(${MAX_QUESTION}자 이내).`);
    }
    if (store.findActive().length > 0) {
      throw new InputError('이전 요청을 처리하는 중입니다. 끝난 뒤(또는 중단한 뒤) 보내 주세요.');
    }
    if (this.#c.pushing) {
      // 푸시가 도는 동안 세션이 같은 저장소에서 커밋·브랜치를 바꾸면 올린 상태와 안내가 어긋난다
      throw new InputError('저장소를 올리는 중입니다. 끝난 뒤 보내 주세요.');
    }
    if (usage.isLimited()) {
      throw new InputError(`Claude 사용량 한도에 걸려 있습니다. 초기화(${usage.limitUntilText() ?? '시각 모름'}) 뒤에 보내 주세요.`);
    }
    let thread = 0;
    if (threadId !== null) {
      const prev = store.find(threadId);
      if (prev === null) {
        throw new InputError(`이어갈 대화를 찾을 수 없습니다: #${threadId}`);
      }
      thread = prev.threadId;
    }
    const t = store.insert(q, thread, this.#c.normalizeModel(model));
    events.emit(eventId(t.id), STATE, '플랫폼 관리 요청 접수 → NEW', NEW);
    log.info(`플랫폼 관리 요청 #${t.id} thread=${t.threadId} model=${t.model ?? '(기본)'}`);
    this.#c.runningId = t.id;
    this.#c.queue.submit(() => this.#runTurn(t.id));
    return t;
  }

  async #runTurn(id: number): Promise<void> {
    const { store } = this.#c.d;
    let t: MaintainTurn | null = null;
    try {
      t = store.find(id);
      if (t === null || t.state !== NEW) {
        return;
      }
      await this.#run(t, this.#c.repo!);
    } catch (e) {
      log.warn(`플랫폼 관리 요청 #${id} 처리 오류: ${String(e)}`);
      if (t !== null) {
        this.#finish(t, FAILED, null, abbreviate(messageOf(e), 500));
      }
    } finally {
      // 어떤 경로로 끝났든 진행 중으로 남기지 않는다(남으면 새 요청을 받지 못한다)
      const now = store.find(id);
      if (now !== null && isActive(now)) {
        this.#finish(now, FAILED, null, '처리 중 오류로 끝났습니다. 다시 보내 주세요.');
      }
      if (this.#c.runningId === id) {
        this.#c.runningId = null;
      }
      this.#c.abortRequested.delete(id);
      this.#c.statusAt = 0; // 저장소 상태가 바뀌었을 수 있다
    }
  }

  /** 임시 파일 자리를 만들어 돌려준다. 정하지 않았거나 만들지 못하면 null(세션은 저장소 밖에 쓰지 못한다). */
  #scratch(): string | null {
    const dir = this.#c.d.scratchDir;
    if (dir == null || dir.trim() === '') {
      return null;
    }
    try {
      mkdirSync(dir, { recursive: true });
      return dir;
    } catch (e) {
      log.warn(`플랫폼 관리 임시 파일 자리를 만들지 못했습니다(${dir}): ${String(e)}`);
      return null;
    }
  }

  async #run(t: MaintainTurn, repo: string): Promise<void> {
    const { store, events, agent, config } = this.#c.d;
    const eid = eventId(t.id);
    const aborted = () => this.#c.abortRequested.has(t.id);
    if (aborted()) {
      this.#finish(t, ABORTED, null, '사용자 중단(시작 전)');
      return;
    }
    const prev = store.lastSession(t.threadId, t.id);
    const resume = prev !== null && prev.trim() !== '';
    let sid = resume ? prev : this.#c.newId();
    t.state = RUNNING;
    t.startedAt = new Date(this.#c.now());
    t.claudeSessionId = sid;
    store.update(t);
    events.emit(eid, STATE, 'NEW → RUNNING', RUNNING);
    const overrides: Overrides = {
      model: t.model,
      effort: config.effort,
      timeoutMs: config.timeoutMs,
      maxTurns: config.maxTurns,
      source: SOURCE,
    };
    const scratch = this.#scratch();
    const sys = systemPrompt(repo, this.#c.d.port, scratch);
    const run = (sessionId: string, again: boolean) =>
      agent.run({
        cwd: repo,
        sessionId,
        resume: again,
        allowedTools: config.tools,
        writeDirs: scratch === null ? [] : [scratch],
        systemAppend: sys,
        prompt: t.question,
        listener: (kind, message, d) => {
          events.emit(eid, kind, message, d);
        },
        stage: 'FIX',
        overrides,
      });
    events.emit(
      eid,
      CLAUDE,
      `▶ 플랫폼 관리 세션 ${resume ? '이어서 ' : ''}시작 (상한 ${Math.floor(config.timeoutMs / 60_000)}분/${config.maxTurns}턴)`,
      t.question,
    );
    try {
      let r: RunResult;
      try {
        r = await run(sid, resume);
      } catch (e) {
        if (e instanceof UsageLimitError || e instanceof AgentTimeoutError || !resume || aborted() || !isSessionMissing(e)) {
          throw e;
        }
        // 세션 파일이 없어졌다(정리됨·경로 이동): 맥락 없이 새 세션으로 한 번 더
        sid = this.#c.newId();
        t.claudeSessionId = sid;
        store.update(t);
        events.emit(eid, INFO, '이전 대화 세션을 찾지 못해 새 세션으로 시작합니다(앞선 대화 맥락 없음)');
        r = await run(sid, false);
      }
      t.turns = r.turns;
      t.inputTokens = inputTotal(r);
      t.outputTokens = r.outputTokens;
      t.elapsedMs = r.elapsedMs;
      events.emit(
        eid,
        CLAUDE,
        `■ 완료 · ${r.turns}턴 · ${tokensText(r)} · ${Math.floor(r.elapsedMs / 1000)}s${r.error ? ' · 오류' : ''}`,
        r.text,
      );
      let text = r.text.trim();
      if (text.length > config.maxAnswerChars) {
        text = `${text.slice(0, config.maxAnswerChars)}\n\n…(답변이 길어 ${config.maxAnswerChars}자에서 잘랐습니다)`;
      }
      if (aborted()) {
        this.#finish(t, ABORTED, text === '' ? null : text, '사용자 중단');
        return;
      }
      if (r.error) {
        // 턴 상한 등: 작업은 저장소에 남아 있다
        this.#finish(
          t,
          FAILED,
          text === '' ? null : text,
          'Claude가 오류로 끝났습니다(턴 상한일 수 있음). 「이어서 진행해 줘」로 계속할 수 있습니다.',
        );
        return;
      }
      this.#finish(t, DONE, text, null);
    } catch (e) {
      if (aborted()) {
        this.#finish(t, ABORTED, null, '사용자 중단 — 그때까지 변경한 내용은 저장소에 남아 있습니다.');
      } else if (e instanceof UsageLimitError) {
        this.#finish(
          t,
          FAILED,
          null,
          `Claude 사용량 한도에 걸렸습니다(초기화 ${this.#c.d.usage.limitUntilText() ?? '시각 모름'}). 변경하던 내용은 저장소에 남아 있으니 초기화 뒤 「이어서 진행해 줘」라고 보내세요.`,
        );
      } else if (e instanceof AgentTimeoutError) {
        this.#finish(t, FAILED, null, `${e.message} — 변경하던 내용은 저장소에 남아 있습니다. 「이어서 진행해 줘」로 계속할 수 있습니다.`);
      } else {
        log.warn(`플랫폼 관리 요청 #${t.id} 실패: ${String(e)}`);
        this.#finish(t, FAILED, null, abbreviate(messageOf(e), 500));
      }
    }
  }

  #finish(t: MaintainTurn, state: string, answer: string | null, error: string | null): void {
    const { store, events, notifications } = this.#c.d;
    t.state = state;
    t.answerMd = answer;
    t.lastError = error;
    t.finishedAt = new Date(this.#c.now());
    store.update(t);
    const eid = eventId(t.id);
    if (error !== null) {
      events.emit(eid, ERROR, error);
    }
    events.emit(eid, STATE, `→ ${state}`, state);
    const done = state === DONE;
    const aborted = state === ABORTED;
    // 알림함에 남긴다(창을 닫아 두고 기다리는 경우). 링크 '#maintain' 은 화면(상단바의 알림함)이 채팅 창을 여는 신호
    notifications.add(
      SOURCE,
      done ? 'ok' : aborted ? 'warn' : 'err',
      `플랫폼 관리 ${done ? '완료' : aborted ? '중단' : '실패'}: ${abbreviate(t.question, 80)}`,
      error,
      '#maintain',
    );
  }

  /** 중단. 시작 전이면 바로 닫고, 실행 중이면 세션을 끊는다(그때까지 고친 내용은 저장소에 남는다). */
  abort(id: number): string {
    const { store, events, agent } = this.#c.d;
    const t = store.find(id);
    if (t === null) {
      return `요청을 찾을 수 없습니다: #${id}`;
    }
    if (!isActive(t)) {
      return `이미 끝난 요청입니다 (${t.state}).`;
    }
    if (this.#c.runningId !== id || t.state === NEW) {
      // 이 프로세스가 돌리지 않는 차례(앞 실행이 남긴 것)이거나 아직 시작 전: 끝낼 실행이 없으니 바로 닫는다.
      // 시작 전 차례의 실행은 NEW 가 아닌 것을 보고 그냥 끝난다(NEW 확인부터 RUNNING 기록까지 await 가 없다)
      this.#finish(t, ABORTED, null, t.state === NEW ? '사용자 중단(시작 전)' : '사용자 중단');
      return '중단했습니다.';
    }
    this.#c.abortRequested.add(id);
    const killed = t.claudeSessionId !== null && agent.kill(t.claudeSessionId);
    if (killed) {
      events.emit(eventId(id), INFO, '중단 요청 — 실행 중인 Claude 프로세스 종료');
    }
    return `중단을 요청했습니다.${killed ? ' 그때까지 변경한 내용은 저장소에 남습니다.' : ''}`;
  }
}
