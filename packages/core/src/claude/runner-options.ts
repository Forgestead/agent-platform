import type { HookCallbackMatcher, HookEvent, Options, SandboxSettings } from '@anthropic-ai/claude-agent-sdk';

import type { EnvMap } from '../config/env.ts';
import { cleanEnv } from '../platform/child-env.ts';
import { blockCredentials, emptyGhConfigDir } from '../platform/credential-block.ts';
import { mergeDisallowed } from './denied-tools.ts';
import { findClaude } from './locator.ts';
import { BASH_MAX_MS, sessionEnv } from './session-env.ts';
import type { RunStream } from './stream.ts';
import type { AskHandler } from './types.ts';

/**
 * 실행기(`runner.ts`)가 SDK 에 넘기는 옵션 만들기와, 도구 호출을 가르는 두 문(범위 지킴, 확인 후 실행).
 * 문 둘은 dev `agent/claude/sdk-agent.ts` 의 `#guardScope`, `#gateWithAsk` 를 옮긴 것이다. 무엇을 막고 물을지는 제품이 정한다.
 */

/** 실행기가 받는 권한 방식. 연구·영상은 앞의 둘만 쓴다. */
export type RunnerPermissionMode = 'dontAsk' | 'acceptEdits' | 'default' | 'bypassPermissions';

/**
 * 범위 지킴: 허용 목록을 쓰는 실행의 PreToolUse 훅이 도구 호출마다 부른다. 글을 돌려주면 그 이유로 거부하고, null 이면 손대지 않는다.
 * 훅의 거부는 사용자, 대상 저장소 설정의 허용보다 앞선다(`isolated: false` 인 실행에서 설정이 경로 규칙을 비켜 가지 않게).
 * 서브 에이전트, 포크의 호출에도 걸린다. `hookSessionId` 는 훅 입력의 `session_id`(포크면 바깥 세션과 다를 수 있다).
 */
export type ToolGuard = (tool: string, input: unknown, hookSessionId: string | null) => string | null;

/**
 * 확인 후 실행: 묻지 않는 호출(`isFree`)과 세션 안에서만 도는 도구(`internal`) 밖의 모든 호출을 `decide` 로 묻는다.
 * 권한 방식은 `default` 로 준다. 답을 기다리는 동안은 무응답 상한을 세지 않는다.
 */
export interface AskGate {
  readonly isFree: (tool: string, input: unknown) => boolean;
  /** 훅이 손대지 않고 Claude Code 의 판단에 맡기는 도구(그래도 권한을 물어 오면 `decide` 로 묻는다). */
  readonly internal?: ReadonlySet<string>;
  readonly decide: AskHandler;
}

/** `buildOptions` 가 요청에서 읽는 것(`ClaudeRunRequest` 의 일부). */
export interface OptionsRequest {
  readonly cwd: string;
  readonly permissionMode: RunnerPermissionMode;
  readonly allowedTools: readonly string[];
  readonly disallowedTools?: readonly string[];
  readonly defaultDisallowed?: boolean;
  readonly appendSystemPrompt?: string | null;
  readonly mcpServers?: Options['mcpServers'];
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly maxTurns?: number;
  readonly effort?: string | null;
  readonly isolated?: boolean;
  readonly skills?: readonly string[] | null;
  readonly teams?: boolean;
  readonly blockCredentials?: boolean;
  readonly guard?: ToolGuard | null;
  readonly ask?: AskGate | null;
}

export interface OptionsDeps {
  readonly osEnv?: EnvMap;
  readonly executable?: string | (() => string);
  readonly ghConfigPrefix?: string;
}

export interface OptionsTarget {
  readonly sessionId: string;
  readonly resume: boolean;
  readonly model: string | null;
}

export function buildOptions(request: OptionsRequest, deps: OptionsDeps, target: OptionsTarget, sandbox: SandboxSettings | null): Options {
  if (request.guard != null && request.ask != null) {
    throw new TypeError('guard 와 ask 는 함께 줄 수 없습니다(둘 다 PreToolUse 훅을 쓴다).');
  }
  // 비밀 변수를 지운 환경에 세션 값과 제품이 주는 값을 얹고, 자격 차단을 마지막에 건다(그 값으로 차단을 풀 수 없게).
  // `env` 를 주지 않으면 SDK 가 process.env 를 통째로 넘긴다
  // 전체 상한을 끄면(0 이하) Bash 도구 상한은 최대(50분)로 — 그대로 넘기면 세션 환경이 가장 짧은 10분으로 둔다
  const timeoutMs = request.timeoutMs > 0 ? request.timeoutMs : BASH_MAX_MS + 60_000;
  const base = sessionEnv(cleanEnv(deps.osEnv ?? process.env), { teams: request.teams === true, timeoutMs });
  const merged: Record<string, string> = { ...base, ...request.extraEnv };
  if (sandbox !== null) {
    // 샌드박스를 띄울 수 없을 때 stderr 만 남기지 않고 이유가 든 결과(startup_failure_reason)를 내게 한다(SDK 문서)
    merged.CLAUDE_CODE_STARTUP_FAILURE_RESULTS = '1';
  }
  // 작업 공간·플랫폼 관리(dev)는 사용자의 git·gh 인증을 그대로 쓴다
  const env =
    request.blockCredentials === false ? merged : blockCredentials(merged, emptyGhConfigDir(deps.ghConfigPrefix ?? 'agent-core-gh-'));
  const append = (request.appendSystemPrompt ?? '').trim();
  const skills = request.skills ?? null;
  const options: Options = {
    cwd: request.cwd,
    pathToClaudeCodeExecutable: executableOf(deps),
    env,
    // 사용자·프로젝트의 settings.json(훅·allow 규칙·플러그인)과 CLAUDE.md 를 싣지 않는다. `['user']` 만 줘도 사용자 allow 규칙이
    // `dontAsk` 에서 통했다(dev 실측). 자동 메모리도 읽고 쓰지 않는다. `isolated: false` 면 둘 다 SDK 기본(모두 싣는다)
    ...(request.isolated === false ? {} : { settingSources: [], settings: { autoMemoryEnabled: false } }),
    // 사용자·프로젝트의 MCP 설정과 claude.ai 커넥터를 싣지 않는다(주는 서버만)
    strictMcpConfig: true,
    // 네이티브 스킬·슬래시 명령을 끈다. 스킬을 주면 끄지 않고 그 스킬만 연다(`--disable-slash-commands` 가 있으면 `Skill` 도구가 없다)
    ...(skills === null ? { extraArgs: { 'disable-slash-commands': null } } : { skills: [...skills] }),
    // 기본 금지를 끄면 요청의 목록이 전부다(dev 는 서브·팀 에이전트를 설정으로 켜고, 금지 목록을 `tools.ts` 한 곳에서 정한다)
    disallowedTools: request.defaultDisallowed === false ? [...(request.disallowedTools ?? [])] : mergeDisallowed(request.disallowedTools),
    allowedTools: [...request.allowedTools],
    permissionMode: request.permissionMode,
    // snapshot: false — 이어 쓴 세션에도 지금의 덧붙임이 반영된다. 기본값이면 처음 것을 계속 쓴다(dev 실측)
    systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: false, ...(append === '' ? {} : { append }) },
    ...(target.resume ? { resume: target.sessionId } : { sessionId: target.sessionId }),
  };
  if (target.model !== null) {
    options.model = target.model;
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
  if (request.permissionMode === 'bypassPermissions') {
    options.allowDangerouslySkipPermissions = true;
  }
  if (sandbox !== null) {
    options.sandbox = sandbox;
  }
  if (request.guard != null) {
    options.hooks = guardHooks(request.guard);
  }
  return options;
}

function guardHooks(guard: ToolGuard): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  return {
    PreToolUse: [
      {
        hooks: [
          async (input) => {
            const {
              tool_name: tool,
              tool_input: args,
              session_id: sid,
            } = input as { tool_name?: unknown; tool_input?: unknown; session_id?: unknown };
            if (typeof tool !== 'string') {
              return {};
            }
            const reason = guard(tool, args, typeof sid === 'string' ? sid : null);
            if (reason === null) {
              return {};
            }
            return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
          },
        ],
      },
    ],
  };
}

/**
 * 확인 후 실행을 옵션에 건다. 권한 방식만으로는 읽기 전용으로 분류된 셸 명령(`ls`·`cat`·`git log`)이 묻지 않고 돈다(dev 실측) →
 * 훅이 그 호출들에도 "묻기"를 돌려줘 `canUseTool` 을 거치게 한다. 금지 목록은 그보다 먼저 적용된다.
 * 허용 목록은 비운다: 이름만 적은 허용 항목은 콜백보다 먼저 통과시킨다 — 그 호출들은 콜백에서 바로 허용한다.
 */
export function gateWithAsk(options: Options, gate: AskGate, stream: RunStream): void {
  const internal = gate.internal ?? new Set<string>();
  options.allowedTools = [];
  options.hooks = {
    PreToolUse: [
      {
        hooks: [
          async (input) => {
            const { tool_name: tool, tool_input: args } = input as { tool_name?: unknown; tool_input?: unknown };
            if (typeof tool === 'string' && (gate.isFree(tool, args) || internal.has(tool))) {
              return {};
            }
            return {
              hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: '실행 전 확인' },
            };
          },
        ],
      },
    ],
  };
  options.canUseTool = async (toolName, input, context) => {
    if (gate.isFree(toolName, input)) {
      return { behavior: 'allow', updatedInput: input };
    }
    // 답을 기다리는 동안은 세션의 출력이 없다 → 무응답 감시를 쉬고, 답이 온 때부터 다시 잰다
    stream.waiting++;
    try {
      const decision = await gate.decide(toolName, input, { signal: context.signal, toolUseId: context.toolUseID });
      if (decision.allow) {
        return { behavior: 'allow', updatedInput: input };
      }
      const reason = blank(decision.message)
        ? '사용자가 이 작업을 허용하지 않았습니다.'
        : `사용자가 허용하지 않았습니다: ${decision.message}`;
      return { behavior: 'deny', message: reason };
    } catch (e) {
      // 확인을 받지 못하면 실행하지 않는다
      return { behavior: 'deny', message: `확인을 받지 못해 실행하지 않았습니다: ${(e as Error).message}` };
    } finally {
      stream.waiting--;
      stream.touch();
    }
  };
}

function executableOf(deps: OptionsDeps): string {
  const given = typeof deps.executable === 'function' ? deps.executable() : deps.executable;
  return given ?? findClaude('claude');
}

export function blank(s: string | null | undefined): s is null | undefined | '' {
  return s == null || s.trim() === '';
}
