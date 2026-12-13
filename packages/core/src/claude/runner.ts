import { type McpServerConfig, type Options, query as sdkQuery, type SandboxSettings } from '@anthropic-ai/claude-agent-sdk';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';

import type { EnvMap } from '../config/env.ts';
import { log } from '../log.ts';
import { cleanEnv } from '../platform/child-env.ts';
import { blockCredentials, emptyGhConfigDir } from '../platform/credential-block.ts';
import { killOrphansOf, killTree } from '../platform/process-tree.ts';
import { isLimitText, parseReset } from '../usage/limit-text.ts';
import { type ChildState, defaultSpawn, exitOf, failure, newChildState, type SpawnFn, track } from './child.ts';
import { mergeDisallowed } from './denied-tools.ts';
import { findClaude } from './locator.ts';
import { BASH_MAX_MS, sessionEnv } from './session-env.ts';
import { errorsOf, resumeTargetMissing, sandboxFailedBeforeStart, sandboxOf, sandboxUnavailable } from './startup-failure.ts';
import { abbreviate, parseResult, type RateLimitInfo, RunStream, type StreamMessage } from './stream.ts';
import {
  AgentError,
  type AgentErrorOptions,
  AgentTimeoutError,
  type ClaudeRunResult,
  type Listener,
  type RunResult,
  SandboxUnavailableError,
  UsageLimitError,
} from './types.ts';

/**
 * Claude 실행기: Claude Agent SDK 로 이 PC 에 설치된 Claude Code 를 한 번 돌린다. 연구·영상 플랫폼이 쓰고, dev 는 나중에 옮긴다.
 * dev `agent/claude/sdk-agent.ts` 의 `#runOnce` 에서 단계·리뷰·확인 후 실행·사용량 기록을 뺀 것이다 — 규칙은 `.claude/rules/claude-runner.md`.
 */

export type { SpawnFn } from './child.ts';
export type { ClaudeRunResult, ClaudeRunUsage } from './types.ts';

export interface ClaudeRunRequest {
  /** 작업 디렉터리(절대 경로). */
  readonly cwd: string;
  readonly prompt: string;
  /** 이어 쓸 세션. 없으면 새 세션(id 는 실행기가 만든다). */
  readonly resumeSessionId?: string | null;
  /** 없으면 Claude Code 기본. */
  readonly model?: string | null;
  readonly effort?: string | null;
  /** 읽기 전용은 `dontAsk`(허용 목록 밖은 모두 거부), 편집은 `acceptEdits`(편집과 작업 폴더 안의 파일 명령은 그냥 돈다). */
  readonly permissionMode: 'dontAsk' | 'acceptEdits';
  /** 허용 도구(Claude Code 표기). 맞춤 도구는 `mcp__<서버>__<도구>` 또는 `mcp__<서버>`. */
  readonly allowedTools: readonly string[];
  /** 기본 금지 목록(`denied-tools.ts`)에 더한다. */
  readonly disallowedTools?: readonly string[];
  readonly appendSystemPrompt?: string | null;
  /** 실을 MCP 서버(앱 안 서버는 `createSdkMcpServer` 결과 — 실행마다 새로 만든다). */
  readonly mcpServers?: Record<string, McpServerConfig>;
  /** 셸을 여는 실행만. 주면 `enabled`, `failIfUnavailable` 이 비어 있을 때(없음·undefined) true 로 채운다(준 값이 이긴다). */
  readonly sandbox?: SandboxSettings | null;
  /** `cleanEnv()` + 세션 값 위에 얹는다(자격 차단은 그 뒤에 건다). */
  readonly extraEnv?: Readonly<Record<string, string>>;
  /** 전체 상한. 0 이하면 끔. */
  readonly timeoutMs: number;
  /**
   * 무응답 상한(마지막 메시지 뒤 — 어떤 메시지든 시계를 되돌린다). 0 이하면 끔. 출력 없는 긴 Bash 동안에도 SDK 가 약 30초마다
   * `tool_progress` 를 보내므로(2.1.346 실측) 30초보다 넉넉히(45초 이상) 둔다.
   */
  readonly idleTimeoutMs: number;
  readonly maxTurns?: number;
  /** 중단. 먼저 부드럽게 멈추고(interrupt), 제때 안 멈추면 프로세스 트리를 죽인다. */
  readonly signal?: AbortSignal;
  /** 활동 이벤트(dev `stream.ts` 의 글 형식 — 화면 계약). TOOL 의 `detail` 에 도구 id·전체 입력 JSON, `meta.toolUseId` 가 온다. */
  readonly onActivity?: Listener;
  /** 실행마다 오는 구독 한도 정보(사용률·리셋 시각). */
  readonly onRateLimit?: (info: RateLimitInfo) => void;
}

/**
 * 오류로 끝난 결과(턴 상한 등) 또는 결과가 온 뒤의 중단. 그때까지의 토큰·세션이 `run` 에 있다 — 작업 줄은 이것으로 토큰을 남긴다.
 */
export class ClaudeRunError extends AgentError {
  readonly run: ClaudeRunResult;
  /** result 의 subtype(`error_max_turns` 등). 중단이면 그때 온 값. */
  readonly subtype: string | null;

  constructor(message: string, run: ClaudeRunResult, subtype: string | null, options: AgentErrorOptions = {}) {
    super(message, options);
    this.name = 'ClaudeRunError';
    this.run = run;
    this.subtype = subtype;
  }
}

/** SDK `query` 중 실행기가 쓰는 부분. */
export interface QueryHandle extends AsyncIterable<unknown> {
  interrupt?: () => Promise<unknown>;
}
export type QueryFn = (params: { prompt: string; options: Options }) => QueryHandle;

export interface Timing {
  /** 상한을 확인하는 간격. */
  readonly tickMs: number;
  /** 중단: 부드럽게 멈추기를 기다리는 시간. 지나면 강제 종료한다. */
  readonly killGraceMs: number;
  /** 강제 종료 뒤 스트림이 끝나기를 기다리는 시간. 지나면 기다리지 않고 끝낸다. */
  readonly stopGraceMs: number;
  /** 결과를 받은 뒤 프로세스가 스스로 끝나기를 기다리는 시간. 지나면 강제 종료한다(결과는 그대로 쓴다). */
  readonly resultGraceMs: number;
}

/** dev 엔진과 같은 값. */
export const DEFAULT_TIMING: Timing = { tickMs: 1000, killGraceMs: 5000, stopGraceMs: 10_000, resultGraceMs: 30_000 };

/** 고른 모델을 쓸 수 없을 때 대신 실행할 모델. */
export const FALLBACK_MODEL = 'opus';

/** 리셋 시각을 모르거나 이미 지난 값일 때 한도가 풀린다고 볼 때까지(dev `UsageLog` 와 같다). */
export const UNKNOWN_RESET_MS = 30 * 60 * 1000;

/** 실행기가 기댈 것. 모두 없어도 된다(시험에서 바꿔 끼운다 — `src/testing/fake-claude.ts`). */
export interface RunnerDeps {
  readonly query?: QueryFn;
  readonly spawn?: SpawnFn;
  readonly now?: () => number;
  /** 정리하기 전의 OS 환경(기본 `process.env`). */
  readonly osEnv?: EnvMap;
  /** Claude Code 실행 파일. 없으면 찾는다(`locator.ts`). */
  readonly executable?: string | (() => string);
  readonly timing?: Partial<Timing>;
  readonly killTree?: (pid: number) => Promise<void>;
  readonly killOrphansOf?: (pid: number, startedAt: number) => Promise<unknown>;
  /** 새 세션 id(기본 UUID). */
  readonly newId?: () => string;
  /** 자격 차단의 빈 gh 설정 폴더 이름 접두어(기본 `agent-core-gh-`). */
  readonly ghConfigPrefix?: string;
}

/**
 * Claude Code 를 한 번 돌린다. 고른 모델을 쓸 수 없으면 같은 세션을 이어 {@link FALLBACK_MODEL} 로 한 번 더 돈다.
 *
 * 던지는 것: 사용량 한도 {@link UsageLimitError}(리셋 시각), 상한 {@link AgentTimeoutError}, 샌드박스 사용 불가
 * {@link SandboxUnavailableError}, 오류로 끝난 결과 {@link ClaudeRunError}(토큰 포함), 중단 `AgentError`(`aborted: true` —
 * 결과가 왔으면 `ClaudeRunError`), 그 밖의 실패 `AgentError`.
 */
export async function runClaude(request: ClaudeRunRequest, deps: RunnerDeps = {}): Promise<ClaudeRunResult> {
  const resumeId = blank(request.resumeSessionId) ? null : request.resumeSessionId.trim();
  const sessionId = resumeId ?? (deps.newId ?? randomUUID)();
  const model = blank(request.model) ? null : request.model.trim();

  let outcome = await runOnce(request, deps, { sessionId, resume: resumeId !== null, model });
  const refused = outcome.result.error && (outcome.modelMissing || isModelUnavailable(outcome.result.text));
  if (refused && model?.toLowerCase() !== FALLBACK_MODEL) {
    emit(request.onActivity, 'ERROR', `⚠ 모델 '${model ?? '기본'}' 사용 불가(권한 없음 또는 미지원) → '${FALLBACK_MODEL}' 로 대체 실행`, outcome.result.text);
    // 거부된 실행도 세션 파일은 만든다. 같은 id 로 새로 시작하면 "already in use" 로 거부되므로 이어서 실행한다(dev 실측)
    outcome = await runOnce(request, deps, { sessionId, resume: true, model: FALLBACK_MODEL });
  }
  if (outcome.result.error) {
    throw new ClaudeRunError(`claude(agent) 오류로 끝남: ${abbreviate(outcome.result.text, 800)}`, outcome.run, outcome.subtype);
  }
  return outcome.run;
}

/** 결과 글이 "그 모델을 쓸 수 없다"는 뜻인지. */
export function isModelUnavailable(text: string): boolean {
  return text.includes('issue with the selected model') || text.includes('unrecognized_model');
}

interface Once {
  readonly sessionId: string;
  readonly resume: boolean;
  readonly model: string | null;
}

interface OnceOutcome {
  readonly result: RunResult;
  readonly run: ClaudeRunResult;
  readonly subtype: string | null;
  readonly modelMissing: boolean;
}

type Stopped = { readonly kind: 'timeout' } | { readonly kind: 'idle'; readonly idleMs: number };

async function runOnce(request: ClaudeRunRequest, deps: RunnerDeps, once: Once): Promise<OnceOutcome> {
  const signal = request.signal;
  if (signal?.aborted === true) {
    throw new AgentError('claude(agent) 실패 (exit=중단): 시작하기 전에 중단을 요청받았습니다.', { aborted: true });
  }
  const now = deps.now ?? Date.now;
  const timing: Timing = { ...DEFAULT_TIMING, ...deps.timing };
  const query = deps.query ?? (sdkQuery as QueryFn);
  const spawn = deps.spawn ?? defaultSpawn;
  const killTreeOf = deps.killTree ?? killTree;
  const sandbox = sandboxOf(request.sandbox);

  const started = now();
  const stream = new RunStream(request.cwd, request.onActivity ?? null, now, (info) => request.onRateLimit?.(info), { toolDetail: true });
  const controller = new AbortController();
  const child: ChildState = newChildState();
  const options = buildOptions(request, deps, once, sandbox);
  options.abortController = controller;
  options.spawnClaudeCodeProcess = (spawnOptions) => track(child, Date.now(), spawn(spawnOptions));

  // ── 멈추기: 상한 초과는 프로세스 트리를 죽이고, 중단은 먼저 부드럽게 멈춘다
  let stopped: Stopped | null = null;
  let forced = false;
  let finished = false;
  let handle: QueryHandle | null = null;
  /** 중단을 요청받은 때 이미 결과가 와 있었는지(그러면 결과를 쓴다). null 이면 중단 없음. */
  let abortedAfterResult: boolean | null = null;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const abandoned = Promise.withResolvers<void>();
  const forceStop = async (): Promise<void> => {
    if (forced || finished) {
      return;
    }
    forced = true;
    if (child.pid !== undefined && !child.exited) {
      // 세션이 띄운 명령까지 죽인다(목록은 세션을 죽이기 전에 뜬다)
      await killTreeOf(child.pid);
    }
    if (finished) {
      return; // 목록을 뜨는 사이에 실행이 끝났다 — 정리는 끝낸 쪽이 했다
    }
    controller.abort();
    timers.push(setTimeout(() => abandoned.resolve(), timing.stopGraceMs));
  };
  const onAbort = () => {
    if (abortedAfterResult !== null || finished) {
      return;
    }
    abortedAfterResult = stream.result !== null;
    const interrupt = handle?.interrupt?.bind(handle);
    if (interrupt === undefined || !child.spawned) {
      void forceStop();
      return;
    }
    // 끼어들기로 멈추면 그때까지의 토큰 수가 든 결과가 온다. 제때 안 끝나면 강제 종료
    interrupt().catch(() => undefined);
    timers.push(setTimeout(() => void forceStop(), timing.killGraceMs));
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const deadline = request.timeoutMs > 0 ? started + request.timeoutMs : Number.POSITIVE_INFINITY;
  const watchdog = setInterval(() => {
    if (stopped !== null || forced || finished) {
      return;
    }
    const at = now();
    if (stream.resultAt !== null) {
      // 결과를 이미 받았다. 상한을 더 세지 않고, 프로세스가 끝나지 않으면(종료 훅·남은 백그라운드 작업) 정리만 한다
      if (at - stream.resultAt >= timing.resultGraceMs) {
        void forceStop();
      }
      return;
    }
    const idle = at - stream.lastActivityAt;
    if (at >= deadline) {
      stopped = { kind: 'timeout' };
    } else if (request.idleTimeoutMs > 0 && stream.waiting === 0 && idle >= request.idleTimeoutMs) {
      // `stream.waiting` 은 dev 「확인 후 실행」(`canUseTool` 이 사람의 답을 기다리는 동안 올린다)의 것이다. core 실행기는
      // `canUseTool` 을 두지 않아 오르지 않으므로 `waiting === 0` 은 늘 참이고, 무응답 시계는 늘 센다(dev 엔진과 같은 꼴로 남겼다).
      // 출력 없는 긴 Bash 도 SDK 가 약 30초마다 `tool_progress` 를 보낸다(2.1.346 실측) — 메시지는 모두 시계를 되돌리므로
      // 무응답 상한을 30초보다 넉넉히(45초 이상) 두면 도는 도구를 끊지 않는다
      stopped = { kind: 'idle', idleMs: idle };
    }
    if (stopped !== null) {
      void forceStop();
    }
  }, timing.tickMs);

  let streamError: unknown = null;
  try {
    const consume = (async () => {
      try {
        handle = query({ prompt: request.prompt, options });
        for await (const message of handle) {
          stream.handle(message as StreamMessage);
        }
      } catch (e) {
        // 오류 결과 뒤에 SDK 가 던지는 예외도 여기로 온다 — 결과가 있으면 결과를 쓴다
        streamError = e;
      }
    })();
    await Promise.race([consume, abandoned.promise]);
    // 스트림이 끝난 직후에는 종료 코드가 아직 안 왔을 수 있다
    await exitOf(child, 2000);
  } finally {
    finished = true;
    clearInterval(watchdog);
    timers.forEach(clearTimeout);
    signal?.removeEventListener('abort', onAbort);
    if (child.pid !== undefined) {
      // 끝난 뒤에도 남은 자손(빌드·스크립트)이 작업 폴더의 파일을 잡지 않게
      await (child.exited ? (deps.killOrphansOf ?? killOrphansOf)(child.pid, child.spawnedAt) : killTreeOf(child.pid));
    }
  }

  const elapsed = now() - started;
  const raw = stream.result;
  const aborted = abortedAfterResult === false;
  if (raw === null) {
    if (aborted) {
      throw failure(child, streamError, stream.lastMessage, '', { aborted: true });
    }
    const timedOut = stopped as Stopped | null;
    if (timedOut?.kind === 'timeout') {
      throw new AgentTimeoutError(false, request.timeoutMs, stream.toolCalls, elapsed);
    }
    if (timedOut?.kind === 'idle') {
      throw new AgentTimeoutError(true, timedOut.idleMs, stream.toolCalls, elapsed);
    }
    // 시작하기 전에(init 도 도구 호출도 없이) 끝났고 stderr 가 샌드박스를 말할 때만 사용 불가로 본다 —
    // 실행 중의 샌드박스 경고·차단 기록 줄은 이 판정에 쓰지 않는다
    if (sandbox !== null && sandboxFailedBeforeStart(stream, child.stderr)) {
      throw new SandboxUnavailableError(abbreviate(child.stderr.trim(), 800));
    }
    throw failure(child, streamError, stream.lastMessage);
  }
  const errors = errorsOf(raw);
  if (resumeTargetMissing(raw, child.stderr)) {
    // 이어 쓸 세션이 없다. 부르는 쪽이 이 글(`no conversation found`, `isSessionMissing(e)`)을 보고 새 세션으로 다시 실행한다 →
    // stderr 에 다른 글(훅 출력·경고)이 있어도 result 의 오류 글이 빠지지 않게 앞에 둔다
    // 시작 실패 이유로만 온 것(글에 그 말이 없음)은 같은 글을 앞에 붙여 `isSessionMissing(e)` 가 알아보게 한다
    const byReason = raw.startup_failure_reason === 'resume_target_not_found' && !/no conversation found/i.test(errors);
    const reason = byReason ? `No conversation found (resume_target_not_found): ${errors}` : errors;
    throw failure(child, null, stream.lastMessage, reason);
  }
  if (sandbox !== null && sandboxUnavailable(raw, errors, stream)) {
    throw new SandboxUnavailableError(abbreviate(errors || child.stderr.trim() || 'sandbox_required_unavailable', 800));
  }

  const result = parseResult(raw, stream.toolCalls, elapsed);
  const run = toRunResult(result, raw, once);
  const subtype = typeof raw.subtype === 'string' ? raw.subtype : null;
  log.info(
    `claude(agent) 완료 cwd=${basename(request.cwd)} resume=${once.resume} model=${once.model ?? '기본'} turns=${result.turns} tools=${result.toolCalls} ` +
      `토큰 in=${run.usage.input + run.usage.cacheRead + run.usage.cacheCreate} out=${run.usage.output} ${elapsed}ms error=${result.error} aborted=${aborted}`,
  );
  if (aborted) {
    throw new ClaudeRunError(`claude(agent) 중단됨 (도구 호출 ${stream.toolCalls}회 후)`, run, subtype, { aborted: true });
  }
  // 답 없이 끝난 실행(오류·빈 글·0턴)인가 — 한도 신호를 봤어도 답이 왔으면 결과를 쓴다
  const unanswered = result.error || result.text.trim() === '' || result.turns === 0;
  if (unanswered && (stream.sawLimit || isLimitText(result.text))) {
    const text = stream.limitText ?? (result.text.trim() !== '' ? result.text : 'Claude 구독 사용량 한도');
    // 한도로 끝난 실행도 토큰을 썼다 — 작업 줄이 `run` 으로 기록한다
    throw new UsageLimitError(text, resetAt(stream.limitUntil ?? parseReset(text, new Date(now())), now()), stream.toolCalls, run);
  }
  return { result, run, subtype, modelMissing: stream.modelMissing };
}

function buildOptions(request: ClaudeRunRequest, deps: RunnerDeps, once: Once, sandbox: SandboxSettings | null): Options {
  // 비밀 변수를 지운 환경에 세션 값과 제품이 주는 값을 얹고, 자격 차단을 마지막에 건다(그 값으로 차단을 풀 수 없게).
  // `env` 를 주지 않으면 SDK 가 process.env 를 통째로 넘긴다
  // 전체 상한을 끄면(0 이하) Bash 도구 상한은 최대(50분)로 — 그대로 넘기면 세션 환경이 가장 짧은 10분으로 둔다
  const timeoutMs = request.timeoutMs > 0 ? request.timeoutMs : BASH_MAX_MS + 60_000;
  const base = sessionEnv(cleanEnv(deps.osEnv ?? process.env), { teams: false, timeoutMs });
  const env: Record<string, string> = { ...base, ...request.extraEnv };
  if (sandbox !== null) {
    // 샌드박스를 띄울 수 없을 때 stderr 만 남기지 않고 이유가 든 결과(startup_failure_reason)를 내게 한다(SDK 문서)
    env.CLAUDE_CODE_STARTUP_FAILURE_RESULTS = '1';
  }
  const append = (request.appendSystemPrompt ?? '').trim();
  const options: Options = {
    cwd: request.cwd,
    pathToClaudeCodeExecutable: executableOf(deps),
    env: blockCredentials(env, emptyGhConfigDir(deps.ghConfigPrefix ?? 'agent-core-gh-')),
    // 사용자·프로젝트의 settings.json(훅·allow 규칙·플러그인)과 CLAUDE.md 를 싣지 않는다. `['user']` 만 줘도 사용자 allow 규칙이
    // `dontAsk` 에서 통했다(dev 실측). 자동 메모리도 읽고 쓰지 않는다
    settingSources: [],
    settings: { autoMemoryEnabled: false },
    // 사용자·프로젝트의 MCP 설정과 claude.ai 커넥터를 싣지 않는다(주는 서버만)
    strictMcpConfig: true,
    // 네이티브 스킬·슬래시 명령을 끈다
    extraArgs: { 'disable-slash-commands': null },
    disallowedTools: mergeDisallowed(request.disallowedTools),
    allowedTools: [...request.allowedTools],
    permissionMode: request.permissionMode,
    // snapshot: false — 이어 쓴 세션에도 지금의 덧붙임이 반영된다. 기본값이면 처음 것을 계속 쓴다(dev 실측)
    systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: false, ...(append === '' ? {} : { append }) },
    ...(once.resume ? { resume: once.sessionId } : { sessionId: once.sessionId }),
  };
  if (once.model !== null) {
    options.model = once.model;
  }
  if (!blank(request.effort)) {
    options.effort = request.effort.trim() as Options['effort'];
  }
  if (request.maxTurns !== undefined && request.maxTurns > 0) {
    options.maxTurns = request.maxTurns;
  }
  if (request.mcpServers !== undefined) {
    options.mcpServers = request.mcpServers;
  }
  if (sandbox !== null) {
    options.sandbox = sandbox;
  }
  return options;
}

function toRunResult(result: RunResult, raw: StreamMessage, once: Once): ClaudeRunResult {
  return {
    sessionId: result.sessionId ?? once.sessionId,
    text: result.text,
    turns: result.turns,
    toolCalls: result.toolCalls,
    durationMs: result.elapsedMs,
    model: once.model,
    usage: {
      input: result.inputTokens,
      output: result.outputTokens,
      cacheRead: result.cacheReadTokens,
      cacheCreate: result.cacheCreateTokens,
      costUsd: typeof raw.total_cost_usd === 'number' && Number.isFinite(raw.total_cost_usd) ? raw.total_cost_usd : null,
    },
  };
}

/** 한도가 풀리는 시각: 모르거나 이미 지났으면 30분 뒤. */
function resetAt(until: Date | null, now: number): Date {
  return until !== null && until.getTime() > now ? until : new Date(now + UNKNOWN_RESET_MS);
}

function executableOf(deps: RunnerDeps): string {
  const given = typeof deps.executable === 'function' ? deps.executable() : deps.executable;
  return given ?? findClaude('claude');
}

function emit(listener: Listener | null | undefined, kind: Parameters<Listener>[0], message: string, detail: string | null): void {
  try {
    listener?.(kind, message, detail);
  } catch {
    // 받는 쪽의 예외는 실행을 멈추지 않는다
  }
}

function blank(s: string | null | undefined): s is null | undefined | '' {
  return s == null || s.trim() === '';
}
