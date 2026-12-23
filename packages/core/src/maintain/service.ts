import {
  type ActionResult,
  MAINTAIN_MAX_QUESTION,
  MAINTAIN_MODELS,
  type MaintainActivity,
  type MaintainChange,
  type MaintainOverview,
  type MaintainStatus,
  type MaintainThread,
  type MaintainTurnView,
} from '../api/maintain.ts';
import { resumeOrRestart, SESSION_RESTARTED } from '../claude/resume.ts';
import { ClaudeRunError, type ClaudeRunResult, type RunClaude } from '../claude/runner.ts';
import { AgentTimeoutError, UsageLimitError } from '../claude/types.ts';
import type { Db } from '../db/database.ts';
import { ChangeFeed } from '../events/change-feed.ts';
import { ConflictError, NotFoundError } from '../http/respond.ts';
import { log } from '../log.ts';
import { InputError } from '../platform/input-error.ts';
import type { RunningProgram } from '../platform/running-build.ts';
import { abbreviate, type GitFn, locateRepo, messageOf, pushRepo, readRepoStatus, type RepoStatus, runGit } from './repo.ts';
import type { MaintainTurn } from './schema.ts';
import { MAINTAIN_DENIED, maintainPrompt, maintainTools } from './session.ts';
import { type MaintainPatch, MaintainStore } from './store.ts';

/** 요청 하나의 상한(dev 와 같다). */
export const MAINTAIN_TIMEOUT_MS = 2 * 60 * 60_000;
export const MAINTAIN_IDLE_MS = 20 * 60_000;
export const MAINTAIN_MAX_TURNS = 300;
const MAX_ANSWER_CHARS = 40_000;
/** 마지막 요청의 활동을 이만큼만 둔다. */
const MAX_ACTIVITY = 300;
const STATUS_CACHE_MS = 3000;

const CONTINUE = '변경하던 내용은 저장소에 남아 있습니다. 「이어서 진행해 줘」라고 보내면 같은 대화로 계속합니다.';

export interface MaintainDeps {
  readonly db: Db;
  readonly run: RunClaude;
  /** 제품 이름(예: `Research Agent`). */
  readonly appName: string;
  /** 서버 패키지 이름(예: `research-agent-server`). 이 이름의 저장소만 소스 저장소로 본다. */
  readonly serverPackage: string;
  readonly home: string;
  /** 설정에 적은 저장소 경로(없으면 홈과 그 위 폴더에서 찾는다)와 그 키 이름. */
  readonly repoDir: string | null;
  readonly repoEnvKey: string;
  /** 실제로 연 포트. */
  readonly port: number;
  /** 제품 설정의 모델과 생각 수준. */
  readonly model: string | null;
  readonly effort: string | null;
  /** 지금 도는 프로그램. `main.ts` 가 다른 초기화 전에 `thisProgram` 으로 만든다(늦으면 그 사이 바뀐 파일이 기준이 된다). */
  readonly program: RunningProgram;
  /** 종료 코드 10 으로 끝나면 다시 띄워 주는 감시자가 있는가. */
  readonly supervised: boolean;
  /** 세션이 읽지 못하게 더 막을 폴더(절대 경로, 예: 옮긴 플랫폼 알림 폴더). */
  readonly denyReadDirs?: readonly string[];
  /** 사용량 한도로 멈춘 시각(제품 작업 줄의 `pausedUntil`). */
  readonly limitedUntil: () => Date | null;
  /** 이 세션이 한도에 걸렸다(제품이 작업 줄을 멈춘다). */
  readonly onLimit: (until: Date, reason: string) => void;
  readonly git?: GitFn;
  readonly now?: () => number;
}

/**
 * 플랫폼 관리(자기 유지보수): 창에서 받은 요청을, 이 플랫폼의 소스 저장소를 작업 폴더로 한 Claude 세션이 처리한다.
 * dev-agent `maintain/service.ts` 에서 옮겼다.
 * - 저장소에서 바로 고친다(worktree 없음). 그래서 한 번에 한 요청만 받는다. 제품의 작업 줄과는 따로 돈다.
 * - 대화 하나가 Claude 세션 하나다. 다시 띄운 뒤에도 이어진다.
 * - 푸시와 재시작은 세션이 하지 않는다. 사람이 버튼으로 한다.
 * - 소스 저장소가 없는 설치(실행 파일만 받음)에서는 꺼져 있다.
 */
export class MaintainService {
  /** 요청의 상태와 활동. 제품이 실시간 알림으로 보낸다. */
  readonly changes = new ChangeFeed<MaintainChange>('플랫폼 관리 알림');
  readonly #d: MaintainDeps;
  readonly #store: MaintainStore;
  readonly #git: GitFn;
  readonly #now: () => number;
  readonly #repo: string | null;
  readonly #reason: string;
  #running: { readonly id: number; readonly threadId: number; readonly abort: AbortController; readonly done: Promise<void> } | null = null;
  #closing = false;
  #pushing = false;
  #seq = 0;
  #activity: MaintainActivity[] = [];
  #status: { readonly at: number; readonly value: RepoStatus } | null = null;

  constructor(deps: MaintainDeps) {
    this.#d = deps;
    this.#now = deps.now ?? Date.now;
    this.#store = new MaintainStore(deps.db, this.#now);
    this.#git = deps.git ?? runGit;
    const found = locateRepo({
      home: deps.home,
      repoDir: deps.repoDir,
      serverPackage: deps.serverPackage,
      envKey: deps.repoEnvKey,
    });
    this.#repo = 'repo' in found ? found.repo : null;
    this.#reason = 'repo' in found ? '' : found.reason;
  }

  /** 요청을 처리하는 중인가(재시작 판단에 쓴다). */
  busy(): boolean {
    return this.#running !== null;
  }

  /** 기동 정리: 앞 프로세스에서 끝나지 않은 요청을 실패로 닫는다. 꺼져 있어도 한다(남으면 다시 켠 뒤 접수가 막힌다). */
  start(): void {
    for (const t of this.#store.active()) {
      this.#update(t.id, {
        state: 'FAILED',
        error:
          t.state === 'RUNNING'
            ? `플랫폼이 재시작되어 중단됐습니다. ${CONTINUE}`
            : '플랫폼이 재시작되어 시작하지 못했습니다. 다시 보내 주세요.',
        finishedAt: new Date(this.#now()),
      });
    }
    log.info(this.#repo === null ? `플랫폼 관리 꺼짐: ${this.#reason}` : `플랫폼 관리 켜짐: 저장소 ${this.#repo}`);
  }

  /** 도는 세션을 멈추고 기다린다(끌 때). */
  async close(): Promise<void> {
    this.#closing = true;
    this.#running?.abort.abort();
    await this.idle();
  }

  /** 도는 요청이 끝나기를 기다린다. */
  async idle(): Promise<void> {
    await this.#running?.done;
  }

  submit(question: string, threadId: number | null = null, model: string | null = null): MaintainTurnView {
    const repo = this.#enabledRepo();
    const text = question.trim();
    if (text === '') {
      throw new InputError('요청을 입력하세요.');
    }
    if (text.length > MAINTAIN_MAX_QUESTION) {
      throw new InputError(`요청이 너무 깁니다(${MAINTAIN_MAX_QUESTION}자까지).`);
    }
    if (model !== null && !MAINTAIN_MODELS.includes(model)) {
      throw new InputError(`모델은 ${MAINTAIN_MODELS.join(', ')} 중 하나여야 합니다.`);
    }
    if (this.#running !== null) {
      throw new ConflictError('이전 요청을 처리하는 중입니다. 끝난 뒤(또는 중단한 뒤) 보내 주세요.');
    }
    if (this.#pushing) {
      throw new ConflictError('저장소를 올리는 중입니다. 끝난 뒤 보내 주세요.');
    }
    if (this.#closing) {
      throw new ConflictError('플랫폼을 종료하는 중입니다.');
    }
    if (this.#d.limitedUntil() !== null) {
      throw new ConflictError('Claude 사용량 한도에 걸려 있습니다. 초기화된 뒤에 보내 주세요.');
    }
    if (threadId !== null && this.#store.thread(threadId).length === 0) {
      throw new NotFoundError(`이어 갈 대화가 없습니다: #${threadId}`);
    }
    const turn = this.#store.insert(text, threadId, model);
    this.#activity = [];
    this.#publish(turn);
    const abort = new AbortController();
    // #run 은 첫 await 전에 던지지 않는다. 끝나면 상태를 비운다
    const done = this.#run(turn, repo, abort.signal).finally(() => {
      this.#running = null;
      this.#status = null;
    });
    this.#running = { id: turn.id, threadId: turn.threadId, abort, done };
    return turnView(turn);
  }

  abort(id: number): ActionResult {
    const turn = this.#store.find(id);
    if (turn === null) {
      throw new NotFoundError(`요청이 없습니다: #${id}`);
    }
    if (this.#running?.id !== id) {
      return { ok: false, result: '이미 끝난 요청입니다.' };
    }
    this.#running.abort.abort();
    return { ok: true, result: '중단을 요청했습니다. 그때까지 변경한 내용은 저장소에 남습니다.' };
  }

  overview(limit = 30): MaintainOverview {
    if (this.#repo === null) {
      return { enabled: false, reason: this.#reason };
    }
    return {
      enabled: true,
      runningThread: this.#running?.threadId ?? null,
      threads: this.#store.threads(Math.max(1, Math.min(limit, 100))),
      defaultModel: this.#d.model,
      repo: this.#repo,
      limitedUntil: this.#d.limitedUntil()?.getTime() ?? null,
    };
  }

  thread(threadId: number): MaintainThread {
    const turns = this.#store.thread(threadId);
    const last = turns.at(-1);
    if (last === undefined) {
      throw new NotFoundError(`대화가 없습니다: #${threadId}`);
    }
    return { threadId, turns: turns.map(turnView), activity: this.#activity.filter((a) => a.turnId === last.id) };
  }

  /** 창 아래 상태 줄. git 을 부르므로 잠깐 둔다. */
  async status(): Promise<MaintainStatus> {
    if (this.#repo === null) {
      return { enabled: false, reason: this.#reason };
    }
    if (this.#status === null || this.#now() - this.#status.at > STATUS_CACHE_MS) {
      this.#status = { at: this.#now(), value: await readRepoStatus(this.#repo, this.#git) };
    }
    const changed = this.#d.program.changed();
    return {
      enabled: true,
      ...this.#status.value,
      busy: this.busy(),
      restart: changed ? (this.#d.supervised ? 'button' : 'manual') : 'none',
    };
  }

  /** 지금 브랜치의 커밋을 origin 으로 올린다. 사람이 버튼으로 부른다. */
  async push(): Promise<ActionResult> {
    const repo = this.#enabledRepo();
    if (this.busy()) {
      return { ok: false, result: '요청을 처리하는 중입니다. 끝난 뒤 올리세요.' };
    }
    if (this.#pushing) {
      return { ok: false, result: '이미 올리는 중입니다.' };
    }
    this.#pushing = true;
    try {
      return await pushRepo(repo, this.#git);
    } finally {
      this.#pushing = false;
      this.#status = null;
    }
  }

  #enabledRepo(): string {
    if (this.#repo === null) {
      throw new ConflictError(`플랫폼 관리를 쓸 수 없습니다: ${this.#reason}`);
    }
    return this.#repo;
  }

  async #run(turn: MaintainTurn, repo: string, signal: AbortSignal): Promise<void> {
    const { id } = turn;
    let patch: MaintainPatch;
    try {
      this.#update(id, { state: 'RUNNING', startedAt: new Date(this.#now()) });
      const result = await resumeOrRestart(
        this.#store.lastSession(turn.threadId, id),
        (session) => this.#claude(turn, repo, session, signal),
        {
          signal,
          onRestart: () => this.#note(id, 'INFO', `${SESSION_RESTARTED} 이전 대화의 맥락은 이어지지 않습니다.`),
        },
      );
      patch = { state: 'DONE', answer: cutAnswer(result.text), error: null, ...usageOf(result) };
    } catch (e) {
      patch = this.#failure(id, e, signal);
    }
    try {
      this.#update(id, { ...patch, finishedAt: new Date(this.#now()) });
    } catch (e) {
      // DB 를 쓰지 못해도 서버를 끝내지 않는다. 남은 상태는 다음 기동의 start() 가 닫는다
      log.error(`플랫폼 관리 요청 #${id}의 결과를 남기지 못했습니다: ${messageOf(e)}`);
    }
  }

  #claude(turn: MaintainTurn, repo: string, session: string | null, signal: AbortSignal): Promise<ClaudeRunResult> {
    const { run, appName, port, effort, model, denyReadDirs = [] } = this.#d;
    // 새 세션 id 를 먼저 남긴다. 도중에 끊겨도 다음 요청이 그 세션을 잇는다
    const sessionId = session ?? crypto.randomUUID();
    this.#store.update(turn.id, { sessionId });
    return run({
      cwd: repo,
      prompt: turn.question,
      ...(session === null ? { sessionId } : { resumeSessionId: session }),
      model: turn.model ?? model,
      effort,
      permissionMode: 'acceptEdits',
      allowedTools: maintainTools(port),
      disallowedTools: [...MAINTAIN_DENIED, ...denyReadDirs.map((d) => `Read(/${d.replaceAll('\\', '/')}/**)`)],
      appendSystemPrompt: maintainPrompt({ appName, repo, port }),
      // 커밋 서명(ssh-agent)이 되게 인증을 끊지 않는다. 푸시는 기본 금지에 있다
      blockCredentials: false,
      timeoutMs: MAINTAIN_TIMEOUT_MS,
      idleTimeoutMs: MAINTAIN_IDLE_MS,
      maxTurns: MAINTAIN_MAX_TURNS,
      signal,
      onActivity: (kind, message) => this.#note(turn.id, kind, message),
    });
  }

  #failure(id: number, e: unknown, signal: AbortSignal): MaintainPatch {
    const run = e instanceof ClaudeRunError || e instanceof UsageLimitError ? e.run : null;
    const used = run === null ? {} : usageOf(run);
    if (signal.aborted) {
      return { state: 'ABORTED', error: `${this.#closing ? '플랫폼을 꺼서' : '사용자가'} 중단했습니다. ${CONTINUE}`, ...used };
    }
    if (e instanceof UsageLimitError) {
      this.#d.onLimit(e.until, e.message);
      return { state: 'FAILED', error: `${e.message} ${CONTINUE}`, ...used };
    }
    log.warn(`플랫폼 관리 요청 #${id} 실패: ${messageOf(e)}`);
    const kept = e instanceof AgentTimeoutError || e instanceof ClaudeRunError;
    return { state: 'FAILED', error: `${abbreviate(messageOf(e), 800)}${kept ? ` ${CONTINUE}` : ''}`, ...used };
  }

  #update(id: number, patch: MaintainPatch): void {
    this.#publish(this.#store.update(id, patch));
  }

  #publish(turn: MaintainTurn): void {
    this.changes.publish({ kind: 'turn', turn: turnView(turn) });
  }

  #note(turnId: number, kind: MaintainActivity['kind'], message: string): void {
    const activity: MaintainActivity = { seq: ++this.#seq, turnId, at: this.#now(), kind, message };
    this.#activity.push(activity);
    if (this.#activity.length > MAX_ACTIVITY) {
      this.#activity.shift();
    }
    this.changes.publish({ kind: 'activity', activity });
  }
}

function usageOf(r: ClaudeRunResult): MaintainPatch {
  return {
    sessionId: r.sessionId,
    turns: r.turns,
    inputTokens: r.usage.input + r.usage.cacheRead + r.usage.cacheCreate,
    outputTokens: r.usage.output,
    elapsedMs: r.durationMs,
  };
}

function cutAnswer(text: string): string {
  const t = text.trim();
  return t.length <= MAX_ANSWER_CHARS ? t : `${t.slice(0, MAX_ANSWER_CHARS)}\n\n(답이 길어 ${MAX_ANSWER_CHARS}자에서 잘랐습니다)`;
}

function turnView(t: MaintainTurn): MaintainTurnView {
  return {
    id: t.id,
    threadId: t.threadId,
    question: t.question,
    answer: t.answer,
    state: t.state,
    model: t.model,
    error: t.error,
    turns: t.turns,
    inputTokens: t.inputTokens,
    outputTokens: t.outputTokens,
    elapsedMs: t.elapsedMs,
    createdAt: t.createdAt.getTime(),
    startedAt: t.startedAt?.getTime() ?? null,
    finishedAt: t.finishedAt?.getTime() ?? null,
  };
}
