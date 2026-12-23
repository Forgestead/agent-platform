/**
 * Claude 실행의 분야와 무관한 타입·오류. dev `agent/coding-agent.ts` 에서 옮겼다 — 단계(`Stage`)·리뷰 타입·`CodingAgent` 포트는
 * dev 에 남는다. 스트림 해석(`stream.ts`)과 실행기(`runner.ts`)가 이것을 쓴다.
 */

/** 엔진이 내는 활동 종류. `▶ 시작`·`■ 완료` 같은 글은 부르는 쪽이 낸다. */
export type ActivityKind = 'TOOL' | 'TOOL_RESULT' | 'TEXT' | 'ERROR';

/** 활동 이벤트에 붙는 것. 스트림의 `toolDetail` 을 켰을 때만 온다(실행기는 켠다). */
export interface ActivityMeta {
  /** TOOL 과 그 TOOL_RESULT 를 짝짓는 도구 호출 id. */
  readonly toolUseId?: string;
}

/**
 * 실행 중 활동을 받는다. 던진 예외는 무시된다(스트림 읽기를 멈추지 않는다).
 * `meta` 는 스트림의 `toolDetail` 을 켰을 때만 넘어온다(끄면 dev 와 같이 인자 셋으로 부른다).
 */
export type Listener = (kind: ActivityKind, message: string, detail: string | null, meta?: ActivityMeta) => void;

export interface AskDecision {
  readonly allow: boolean;
  /** 거부 사유. 세션에 그대로 전달된다. */
  readonly message?: string | null;
}

/**
 * 「확인 후 실행」에서 도구를 쓰기 전에 사용자에게 묻는다. 답이 올 때까지 실행이 멈춘다 —
 * 대기 상한(dev 는 40분, 무응답 상한보다 짧아야 한다)은 이 함수를 주는 쪽이 둔다. `signal` 은 실행이 끝나거나 중단되면 켜진다.
 */
export type AskHandler = (
  toolName: string,
  input: Record<string, unknown>,
  context: { readonly signal: AbortSignal; readonly toolUseId: string },
) => Promise<AskDecision>;

/**
 * 권한 방식. 없으면 구현체 기본(읽기 전용 단계는 허용 목록만, 수정 단계는 편집까지).
 * - `bypass`: 묻지 않고 전부 실행(금지 목록은 그대로 적용).
 * - `ask`: 허용 목록(이름만 적은 도구) 밖의 모든 호출을 `decide` 로 묻는다.
 */
export type Permission = { readonly mode: 'bypass' } | { readonly mode: 'ask'; readonly decide: AskHandler };

/** 한 번 실행한 결과(result 메시지를 옮긴 것 — `stream.ts` 의 `parseResult`). */
export interface RunResult {
  readonly text: string;
  readonly sessionId: string | null;
  /** 오류로 끝났는지(턴 상한 포함). 예외가 아니라 결과로 온다. */
  readonly error: boolean;
  readonly costUsd: number;
  readonly turns: number;
  /** 스트림에서 센 도구 호출 수. */
  readonly toolCalls: number;
  /** 엔진이 잰 실행 시간. */
  readonly elapsedMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreateTokens: number;
}

export function inputTotal(r: RunResult): number {
  return r.inputTokens + r.cacheReadTokens + r.cacheCreateTokens;
}

/** 실행기(`runner.ts`) 한 번의 토큰·비용. */
export interface ClaudeRunUsage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheCreate: number;
  /** Claude Code 가 알려 준 비용(구독이면 환산값). 오지 않았으면 null. */
  readonly costUsd: number | null;
}

/** 실행기(`runner.ts`) 한 번의 결과. 오류(`ClaudeRunError`·`UsageLimitError`)에도 실린다 — 작업 줄이 그 토큰을 남긴다. */
export interface ClaudeRunResult {
  readonly sessionId: string;
  readonly text: string;
  readonly turns: number;
  readonly toolCalls: number;
  readonly durationMs: number;
  /** 실제로 돈 모델(대체 실행이면 `opus`). 요청에 없었으면 null(Claude Code 기본). */
  readonly model: string | null;
  readonly usage: ClaudeRunUsage;
}

export interface AgentErrorOptions {
  /** 부르는 쪽이 중단했다(signal·kill). */
  readonly aborted?: boolean;
  readonly cause?: unknown;
}

/** 엔진이 던지는 오류의 바탕. 메시지는 `claude(agent) …` 로 시작한다(부르는 쪽이 글자를 본다 — 예: `no conversation found`). */
export class AgentError extends Error {
  /** 부르는 쪽의 중단으로 끝났는지. 중단은 실패가 아니라 취소로 다룬다(작업 줄은 ABORTED). */
  readonly aborted: boolean;

  constructor(message: string, options: AgentErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AgentError';
    this.aborted = options.aborted === true;
  }
}

/** 이어 쓸 세션이 없다는 엔진 오류인가(첫 실행이 Claude 에 닿기 전에 끝났거나 세션 파일이 정리됐다). */
export function isSessionMissing(e: unknown): boolean {
  return e instanceof AgentError && e.message.toLowerCase().includes('no conversation found');
}

/** 실행 시간 상한(`idle=false`) 또는 무응답 상한(`idle=true`, `limitMs` 는 그 순간 잰 무응답 시간)을 넘겨 중단했다. */
export class AgentTimeoutError extends AgentError {
  readonly idle: boolean;
  readonly limitMs: number;
  readonly toolCalls: number;
  readonly elapsedMs: number;

  constructor(idle: boolean, limitMs: number, toolCalls: number, elapsedMs: number) {
    super(
      idle
        ? `claude(agent) 무응답 ${minutes(limitMs)}분 — 멈춘 것으로 보고 중단 (도구 호출 ${toolCalls}회, 경과 ${minutes(elapsedMs)}분)`
        : `claude(agent) 타임아웃 (${minutes(limitMs)}분 상한, 도구 호출 ${toolCalls}회 후)`,
    );
    this.name = 'AgentTimeoutError';
    this.idle = idle;
    this.limitMs = limitMs;
    this.toolCalls = toolCalls;
    this.elapsedMs = elapsedMs;
  }
}

/** 구독 사용량 한도에 걸렸다. `until` 뒤에 다시 실행할 수 있다. */
export class UsageLimitError extends AgentError {
  readonly until: Date;
  readonly toolCalls: number;
  /** 한도로 끝난 실행의 결과(토큰·세션). 실행기가 result 를 받았을 때 채운다. 없으면 null. */
  readonly run: ClaudeRunResult | null;

  constructor(text: string, until: Date, toolCalls: number, run: ClaudeRunResult | null = null) {
    const head = text.length > 120 ? `${text.slice(0, 120)}…` : text;
    super(`Claude 사용량 한도 도달 (초기화 ${clock(until)}, 도구 호출 ${toolCalls}회 후): ${head}`);
    this.name = 'UsageLimitError';
    this.until = until;
    this.toolCalls = toolCalls;
    this.run = run;
  }
}

/**
 * 샌드박스를 요청했는데 이 OS·설치에서 쓸 수 없어 실행하지 않았다(`sandbox.failIfUnavailable` — 실행기 기본값 true).
 * 셸을 여는 실행을 샌드박스 없이 돌리지 않으려는 것이다. 부르는 쪽은 실행을 막거나, 사용자에게 알리고 셸 없이 돌린다.
 */
export class SandboxUnavailableError extends AgentError {
  /** Claude Code 가 알린 까닭(가능하면 원문). */
  readonly detail: string;

  constructor(detail: string) {
    super(`claude(agent) 이 OS·설치에서는 샌드박스를 쓸 수 없어 실행하지 않았습니다: ${detail}`);
    this.name = 'SandboxUnavailableError';
    this.detail = detail;
  }
}

function minutes(ms: number): number {
  return Math.floor(ms / 60_000);
}

/** 이 PC 의 시간대로 `14:20`(초가 0 이 아니면 `14:20:37`). */
function clock(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const head = `${two(at.getHours())}:${two(at.getMinutes())}`;
  return at.getSeconds() === 0 ? head : `${head}:${two(at.getSeconds())}`;
}
