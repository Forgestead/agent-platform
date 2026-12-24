import { log } from '@forgestead/agent-core/log.ts';

import {
  AgentTimeoutError,
  type AskDecision,
  inputTotal,
  isSessionMissing,
  type Overrides,
  type Permission,
  type RunResult,
  tokensText,
  UsageLimitError,
} from '../agent/coding-agent.ts';
import { CLAUDE, ERROR, INFO, REPLY, STATE } from '../issue/event-bus.ts';
import { changes, snapshot } from './files-snapshot.ts';
import { bashLimitMinutes, systemPrompt } from './prompts.ts';
import type { WorkspaceContext } from './service-context.ts';
import { isDirectory, messageOf } from './service-shared.ts';
import {
  abbreviate,
  ABORTED,
  ASK,
  detail,
  DONE,
  eventId,
  FAILED,
  mcpList,
  RUNNING,
  shortenPath,
  skillList,
  SOURCE,
  summarize,
  type Workspace,
  type WorkspaceTurn,
} from './workspace.ts';

/** 확인 대기 상한: 에이전트 무응답 상한(45분)보다 짧아야 답이 없을 때 세션이 죽지 않고 「거부」로 이어진다. */
export const ASK_WAIT_MS = 40 * 60_000;

/** 「확인 후 실행」에서 묻지 않는 도구: 폴더 안을 읽고 찾는 것만(웹 접근·수정·실행은 확인을 거친다). */
export const READ_TOOLS: readonly string[] = ['Read', 'Grep', 'Glob', 'LS'];

/** 턴 하나의 실행: 에이전트 실행, 「확인 후 실행」의 답 기다리기, 끝맺음과 알림. */
export class WorkspaceTurnRun {
  readonly #c: WorkspaceContext;

  constructor(c: WorkspaceContext) {
    this.#c = c;
  }

  async run(t: WorkspaceTurn, w: Workspace): Promise<void> {
    const { store, events, agent, config, approvals, checkpoints, catalog } = this.#c.d;
    const eid = eventId(t.id);
    const aborted = () => this.#c.abortRequested.has(t.id);
    if (aborted()) {
      await this.finish(t, w, ABORTED, null, '사용자 중단(시작 전)');
      return;
    }
    const dir = w.path;
    if (!isDirectory(dir)) {
      await this.finish(t, w, FAILED, null, `폴더가 없습니다: ${w.path}`);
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
    const before = await snapshot(dir);
    if (before !== null) {
      this.#c.snapshots.set(t.id, before);
      // 되돌리기 지점: 폴더의 사본을 지금 상태와 맞춰 둔다(달라진 파일만 복사 — 처음 한 번만 오래 걸린다). 큰 폴더는 건너뛴다
      const t0 = this.#c.now();
      if (await checkpoints.sync(w.id, dir, before)) {
        this.#c.checkpointed.add(t.id);
        const ms = this.#c.now() - t0;
        if (ms > 3000) {
          events.emit(eid, INFO, `되돌리기 지점 준비 ${Math.floor(ms / 1000)}초(파일 ${before.size}개)`);
        }
      }
    }
    // 화면에서 앞선 요청의 변경을 되돌렸으면 세션은 그 사실을 모른다 — 이번 요청 앞에 알려 준다
    let question = t.question + this.#c.d.attachments.promptNote(t); // 첨부 이미지가 있으면 경로 안내를 덧붙인다
    const undone = this.#revertedSince(t);
    if (undone.length > 0) {
      question =
        `(참고: 사용자가 화면에서 앞선 요청의 파일 변경을 요청 전 상태로 되돌렸습니다 — ${undone.join(' / ')}` +
        `. 기억하고 있는 파일 내용이 지금과 다를 수 있으니 필요한 파일은 다시 읽고 진행하세요.)\n\n${question}`;
    }
    const sys = systemPrompt(w, dir, bashLimitMinutes(config.timeoutMs));
    let permission: Permission;
    if (w.mode === ASK) {
      approvals.open(t.id);
      permission = { mode: 'ask', decide: (tool, input, ctx) => this.#askUser(t.id, tool, input, ctx.signal) };
    } else {
      permission = { mode: 'bypass' };
    }
    const overrides: Overrides = {
      model: t.model,
      effort: config.effort,
      timeoutMs: config.timeoutMs,
      maxTurns: config.maxTurns,
      source: SOURCE,
      access: { permission, mcpServers: mcpList(w, catalog?.mcpNames() ?? []), skills: skillList(w) },
    };
    const run = (sessionId: string, again: boolean) =>
      agent.run({
        cwd: dir,
        sessionId,
        resume: again,
        allowedTools: READ_TOOLS, // bypass 에서는 뜻이 없다(전부 실행). ask 에서는 이 목록만 묻지 않고 허용
        systemAppend: sys,
        prompt: question,
        readDirs: this.#c.images.readDirs(t), // 첨부는 작업 폴더 밖이라 따로 연다
        listener: (kind, message, d) => {
          events.emit(eid, kind, message, d);
        },
        stage: 'FIX',
        overrides,
      });
    events.emit(
      eid,
      CLAUDE,
      `▶ 작업 공간 「${w.name}」 세션 ${resume ? '이어서 ' : ''}시작 (상한 ${Math.floor(config.timeoutMs / 60_000)}분/${config.maxTurns}턴)`,
      t.question,
    );
    // 여기부터 `agent.run` 까지 `await` 가 없다: 중단은 이 확인 앞에 오거나(세션을 띄우지 않는다), 뒤에 오면 엔진이 그 세션을 끊는다
    if (aborted()) {
      await this.finish(t, w, ABORTED, null, '사용자 중단(시작 전)');
      return;
    }
    try {
      let r: RunResult;
      try {
        r = await run(sid, resume);
      } catch (e) {
        if (e instanceof UsageLimitError || e instanceof AgentTimeoutError || !resume || aborted() || !isSessionMissing(e)) {
          throw e;
        }
        // 세션 파일이 없어졌다(정리됨·폴더 이동): 맥락 없이 새 세션으로 한 번 더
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
      // 답은 어떻게 끝났든 같은 상한으로 자른다(중단한 차례도 — 대화 상세는 화면이 2초마다 다시 받는다)
      let text = r.text.trim();
      if (text.length > config.maxAnswerChars) {
        text = `${text.slice(0, config.maxAnswerChars)}\n\n…(답변이 길어 ${config.maxAnswerChars}자에서 잘랐습니다)`;
      }
      if (aborted()) {
        await this.finish(t, w, ABORTED, text === '' ? null : text, '사용자 중단');
        return;
      }
      if (r.error) {
        // 턴 상한 등: 작업은 폴더에 남아 있다
        await this.finish(
          t,
          w,
          FAILED,
          text === '' ? null : text,
          'Claude가 오류로 끝났습니다(턴 상한일 수 있음). 「이어서 진행해 줘」로 계속할 수 있습니다.',
        );
        return;
      }
      await this.finish(t, w, DONE, text, null);
    } catch (e) {
      if (aborted()) {
        await this.finish(t, w, ABORTED, null, '사용자 중단 — 그때까지 변경한 내용은 폴더에 남아 있습니다.');
      } else if (e instanceof UsageLimitError) {
        await this.finish(
          t,
          w,
          FAILED,
          null,
          `Claude 사용량 한도에 걸렸습니다(초기화 ${this.#c.d.usage.limitUntilText() ?? '시각 모름'}). 그때까지 변경한 내용은 폴더에 남아 있으니 초기화 뒤 「이어서 진행해 줘」라고 보내세요.`,
        );
      } else if (e instanceof AgentTimeoutError) {
        await this.finish(
          t,
          w,
          FAILED,
          null,
          `${e.message} — 그때까지 변경한 내용은 폴더에 남아 있습니다. 「이어서 진행해 줘」로 계속할 수 있습니다.`,
        );
      } else {
        log.warn(`작업 공간 요청 #${t.id} 실패: ${String(e)}`);
        await this.finish(t, w, FAILED, null, abbreviate(messageOf(e), 500));
      }
    }
  }

  async finish(t: WorkspaceTurn, w: Workspace | null, state: string, answer: string | null, error: string | null): Promise<void> {
    const { store, events, notifications, checkpoints } = this.#c.d;
    t.state = state;
    t.answerMd = answer;
    t.lastError = error;
    t.finishedAt = new Date(this.#c.now());
    // 이번 차례에 바뀐 파일: 실행 직전 스냅샷과 지금을 비교(셸로 바꾼 것도 잡힌다). 실패·중단이어도 남긴다
    const before = this.#c.snapshots.get(t.id);
    this.#c.snapshots.delete(t.id);
    if (before !== undefined && w !== null) {
      try {
        const after = await snapshot(w.path);
        const ch = changes(before, after);
        t.changed = ch.length === 0 ? null : ch.join('\n');
        if (ch.length > 0 && this.#c.checkpointed.delete(t.id)) {
          // 바뀐 파일의 요청 전·후 내용을 떼어 둔다(그 차례의 변경분 보기·되돌리기). 목록은 잘리지 않은 전체로
          await checkpoints.capture(w.id, t.id, w.path, changes(before, after, Number.MAX_SAFE_INTEGER));
        }
      } catch (e) {
        log.warn(`작업 공간 요청 #${t.id} 변경 기록 실패: ${String(e)}`);
      }
    }
    store.update(t);
    const eid = eventId(t.id);
    if (error !== null) {
      events.emit(eid, ERROR, error);
    }
    events.emit(eid, STATE, `→ ${state}`, state);
    const done = state === DONE;
    const aborted = state === ABORTED;
    // 알림함에 남긴다(다른 탭을 보며 기다리는 경우). 링크는 그 대화로
    notifications.add(
      SOURCE,
      done ? 'ok' : aborted ? 'warn' : 'err',
      `${w === null ? '작업 공간' : w.name} ${done ? '완료' : aborted ? '중단' : '실패'}: ${abbreviate(t.question, 80)}`,
      error,
      `/workspace#w=${t.workspaceId}&t=${t.threadId}`,
    );
  }

  /** 엔진이 부른다: 사용자에게 묻고 답을 기다린다(최대 {@link ASK_WAIT_MS}). 활동 로그에 대기·결과를 남겨 화면이 알 수 있게 한다. */
  async #askUser(turnId: number, tool: string, input: Record<string, unknown>, signal: AbortSignal): Promise<AskDecision> {
    const { store, events, notifications, approvals } = this.#c.d;
    const turn = store.find(turnId);
    const ws = turn === null ? null : store.findWorkspace(turn.workspaceId);
    // 작업 공간 안의 경로는 상대 경로로 줄여 보여 준다(긴 절대 경로에 파일 이름이 묻힌다)
    const sum = ws === null ? summarize(input) : shortenPath(summarize(input), ws.path);
    const eid = eventId(turnId);
    events.emit(eid, INFO, `확인 대기 — ${tool}${sum === '' ? '' : `: ${abbreviate(sum, 120)}`}`);
    if (turn !== null && ws !== null) {
      // 다른 탭을 보고 있어도 알 수 있게 알림함에 남긴다(요청 하나에 한 번만 — 확인마다 남기면 시끄럽다)
      if (!this.#c.askNotified.has(turnId)) {
        this.#c.askNotified.add(turnId);
        notifications.add(
          SOURCE,
          'warn',
          `${ws.name} 확인 필요: ${tool}${sum === '' ? '' : ` ${abbreviate(sum, 60)}`}`,
          '실행 전 확인을 기다리고 있습니다. 답이 없으면 40분 뒤 거부로 처리됩니다.',
          `/workspace#w=${ws.id}&t=${turn.threadId}`,
        );
      }
    }
    const d = await approvals.wait(turnId, tool, sum, detail(input), ASK_WAIT_MS, signal);
    events.emit(eid, REPLY, `${d.allow ? '허용 — ' : '거부 — '}${tool}${d.message ? ` (${abbreviate(d.message, 120)})` : ''}`);
    return d;
  }

  /** 이 대화에서, 세션이 마지막으로 돈 뒤에 사용자가 되돌린 차례들(요청 앞부분). 세션에 알려 줄 것이 없으면 빈 목록. */
  #revertedSince(t: WorkspaceTurn): string[] {
    const thread = this.#c.d.store.findThread(t.threadId);
    // 세션이 마지막으로 돈 때: 실제로 시작한 차례만 본다(`lastSession` 과 같은 기준). 시작 전에 끝난 차례(중단·폴더 없음)를
    // 넣으면 그 뒤의 되돌리기만 남고, 그 앞의 되돌리기는 세션이 듣지 못한 채 빠진다
    let lastRun: number | null = null;
    for (const x of thread) {
      if (x.id < t.id && x.startedAt !== null && x.finishedAt !== null) {
        lastRun = x.finishedAt.getTime();
      }
    }
    const out: string[] = [];
    for (const x of thread) {
      if (x.id < t.id && x.revertedAt !== null && lastRun !== null && x.revertedAt.getTime() >= lastRun) {
        out.push(`「${abbreviate(x.question, 60)}」`);
      }
    }
    return out;
  }
}
