import type { McpServerConfig, SandboxSettings } from '@anthropic-ai/claude-agent-sdk';

import type { AskGate, RunnerPermissionMode, ToolGuard } from './runner-options.ts';
import type { RateLimitInfo, StreamMessage } from './stream.ts';
import type { ClaudeRunResult, Listener, RunResult } from './types.ts';

/** 실행기(`runner.ts`)의 요청과 한 차례 결과 타입. 실행기가 다시 내보낸다 — `runner.ts` 에서 가져온다. */

export interface ClaudeRunRequest {
  /** 작업 디렉터리(절대 경로). */
  readonly cwd: string;
  readonly prompt: string;
  /** 이어 쓸 세션. 없으면 새 세션(id 는 실행기가 만든다). */
  readonly resumeSessionId?: string | null;
  /** 없으면 Claude Code 기본. */
  readonly model?: string | null;
  readonly effort?: string | null;
  /**
   * 읽기 전용은 `dontAsk`(허용 목록 밖은 모두 거부), 편집은 `acceptEdits`(편집과 작업 폴더 안의 파일 명령은 그냥 돈다).
   * `default` 는 확인 후 실행(`ask`)과 함께, `bypassPermissions` 는 묻지 않고 전부 실행(금지 목록은 그대로) — dev 의 작업 공간이 쓴다.
   */
  readonly permissionMode: RunnerPermissionMode;
  /** 허용 도구(Claude Code 표기). 맞춤 도구는 `mcp__<서버>__<도구>` 또는 `mcp__<서버>`. */
  readonly allowedTools: readonly string[];
  /** 기본 금지 목록(`denied-tools.ts`)에 더한다. */
  readonly disallowedTools?: readonly string[];
  /**
   * false 면 기본 금지 목록을 더하지 않고 `disallowedTools` 만 쓴다. 기본 true. 금지 목록 전체를 스스로 정하는 제품(dev:
   * 서브·팀 에이전트를 설정으로 켠다)만 끈다 — 끄는 쪽이 비밀 자리, `.env`, 범위 밖 도구를 스스로 막아야 한다.
   */
  readonly defaultDisallowed?: boolean;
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
  // ── 아래는 dev 엔진이 쓴다. 주지 않으면 연구·영상이 쓰던 동작 그대로다
  /** 새 세션의 id. 없으면 실행기가 만든다. `resumeSessionId` 가 있으면 쓰지 않는다. */
  readonly sessionId?: string | null;
  /** false 면 사용자·프로젝트 설정(`settingSources`)과 자동 메모리를 SDK 기본대로 싣는다. 기본 true(격리). */
  readonly isolated?: boolean;
  /** 열 스킬(예: `code-review`). 주면 슬래시 명령을 끄지 않고 이 스킬만 연다. 기본은 슬래시 명령을 끈다. */
  readonly skills?: readonly string[] | null;
  /** 팀 에이전트 허용(세션 환경). 기본 false. 도구 금지는 `disallowedTools` 로 따로 한다. */
  readonly teams?: boolean;
  /** false 면 사용자의 git·gh 인증을 끊지 않는다. 기본 true. */
  readonly blockCredentials?: boolean;
  /** 활동 이벤트의 도구 상세(`stream.ts` 의 `toolDetail`). 기본 true, dev 는 false. */
  readonly toolDetail?: boolean;
  /** 범위 지킴(PreToolUse 훅의 거부). `ask` 와 함께 주지 않는다. */
  readonly guard?: ToolGuard | null;
  /** 확인 후 실행. 허용 목록을 비우고 훅과 `canUseTool` 로 묻는다. `permissionMode: 'default'` 와 함께 준다. */
  readonly ask?: AskGate | null;
  /** 스트림 메시지를 그대로 받는다(예외는 무시). dev PR 리뷰의 감지기가 쓴다. */
  readonly onMessage?: (message: StreamMessage) => void;
}

/** {@link runClaudeOnce} 한 번이 도는 세션과 모델. */
export interface ClaudeAttemptTarget {
  readonly sessionId: string;
  /** true 면 `sessionId` 를 이어 쓴다. */
  readonly resume: boolean;
  /** null 이면 Claude Code 기본. */
  readonly model: string | null;
}

/** 스트림에서 본 사용량 한도 신호(`stream.ts`). */
export interface LimitSeen {
  /** 한도 이벤트의 거부, `rate_limit` 오류, 실행의 마지막 글인 한도 문구 중 하나를 봤다. */
  readonly seen: boolean;
  /** 구조화된 신호(앞의 둘)만. */
  readonly signal: boolean;
  readonly text: string | null;
  readonly until: Date | null;
}

/** {@link runClaudeOnce} 의 결과: result 가 온 한 번. 오류 결과, 한도, 중단도 던지지 않고 여기에 싣는다. */
export interface ClaudeAttempt {
  /** result 메시지를 옮긴 것(`error` 가 오류 결과). */
  readonly result: RunResult;
  readonly raw: StreamMessage;
  readonly run: ClaudeRunResult;
  readonly subtype: string | null;
  /** 모델을 쓸 수 없다는 신호를 봤다(대체 실행은 부르는 쪽이 정한다). */
  readonly modelMissing: boolean;
  /** 결과가 오기 전에 중단을 요청받았고, 끼어들기로 멈춰 그때까지의 토큰이 든 결과가 왔다(`runClaude` 는 `ClaudeRunError` 로 던진다). */
  readonly aborted: boolean;
  /** init 이 알려 준 Claude Code 버전. */
  readonly cliVersion: string | null;
  readonly limit: LimitSeen;
}
