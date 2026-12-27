import { homedir } from 'node:os';
import { basename, join } from 'node:path';

import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import {
  type AskGate,
  type ClaudeAttempt,
  FALLBACK_MODEL,
  isModelUnavailable,
  runClaudeOnce,
  type ToolGuard,
  unanswered,
} from '@forgestead/agent-core/claude/runner.ts';
import { DEFAULT_PORT_ENV } from '@forgestead/agent-core/claude/session-env.ts';
import { type StreamMessage, withModelUsage } from '@forgestead/agent-core/claude/stream.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { isLimitText } from '@forgestead/agent-core/usage/limit-text.ts';

import pkg from '../../../package.json' with { type: 'json' };
import type { AgentConfig } from '../../config/config.ts';
import {
  AgentError,
  type AskHandler,
  type ExtraMcp,
  type Listener,
  type RunRequest,
  type RunResult,
  type Stage,
  UsageLimitError,
} from '../coding-agent.ts';
import { LiveInput } from './live-input.ts';
import { mcpWatch } from './mcp-watch.ts';
import { type PathScope, scopeFileTools } from './path-rules.ts';
import type { LimitSignal } from './review.ts';
import { REVIEW_COMMAND } from './review-support.ts';
import { explicitRuleRoots, fileCallInScope, OUT_OF_SCOPE_REASON, ownToolResult, scopeGuardDecision } from './scope-guard.ts';
import type { ActiveRun, SdkContext } from './sdk-context.ts';
import {
  allowList,
  ASK_INTERNAL_TOOLS,
  askFreeFileTools,
  askFreeNames,
  disallowedTools,
  permissionMode,
  REVIEW_TOOLS,
  skillStageKey,
  stageNote,
} from './tools.ts';

export const PROVIDER = 'claude-agent-sdk';

/** 함께 설치한 SDK 버전(`package.json` 에 정확한 번호로 고정한다). */
export const SDK_VERSION: string = pkg.dependencies['@anthropic-ai/claude-agent-sdk'];

/**
 * 이 SDK 가 짝으로 삼는 Claude Code 버전. SDK 0.3.N 은 Claude Code 2.1.N 에 맞춰 나온다(SDK 문서).
 * 설치 점검이 사용자의 Claude Code 가 이보다 낮은지 볼 때 쓴다. 번호 체계가 바뀌어 읽을 수 없으면 null.
 */
export function expectedClaudeCodeVersion(sdkVersion: string = SDK_VERSION): string | null {
  const m = /^0\.3\.(\d+)$/.exec(sdkVersion);
  return m === null ? null : `2.1.${m[1]}`;
}

/** `#runOnce` 한 번. */
interface Once {
  readonly request: RunRequest;
  readonly run: ActiveRun;
  readonly stage: Stage;
  readonly resume: boolean;
  readonly model: string;
  readonly effort: string;
  /**
   * PR 리뷰의 한 차례(REVIEW 단계)일 때만. 스트림 메시지를 모으고(감지기가 본다), 한도를 예외로 던지지 않고 돌려주고,
   * 토큰을 포크 안의 호출까지 합쳐 센다. `skill` 이면 `/code-review` 를 부를 수 있게 `Skill` 도구를 켠다.
   */
  readonly review?: { readonly skill: boolean; readonly messages: StreamMessage[] };
}

interface OnceOutcome {
  readonly result: RunResult;
  readonly modelMissing: boolean;
  /** 한도 신호를 봤으면(리뷰 차례만 — 다른 실행은 예외로 던진다). */
  readonly limit: LimitSignal | null;
}

const MCP_NOTE = '\nMCP 도구는 원인 확인·재현·검증에만 쓰고, 조회 실패가 작업을 막지 않게 하세요.';

/** 한 번의 실행: 단계 정책으로 요청을 만들어 core 실행기를 부르고, 사용량과 한도를 적는다. 모델 대체도 여기서 한다. */
export class SdkRun {
  readonly #c: SdkContext;

  constructor(c: SdkContext) {
    this.#c = c;
  }

  /** 단계의 모델로 실행하고, 그 모델을 쓸 수 없으면 같은 세션을 이어 대체 모델로 한 번 더 실행한다. */
  async withFallback(request: RunRequest, run: ActiveRun): Promise<RunResult> {
    const stage = request.stage ?? 'ANALYZE';
    let { model, effort } = this.#c.stageModel(stage);
    const overrides = request.overrides ?? null;
    if (!blank(overrides?.model)) {
      model = overrides!.model!.trim();
    }
    if (!blank(overrides?.effort)) {
      effort = overrides!.effort!.trim();
    }

    const first = await this.runOnce({ request, run, stage, resume: request.resume, model, effort });
    const unavailable = first.modelMissing || isModelUnavailable(first.result.text);
    if (!first.result.error || !unavailable || model.toLowerCase() === FALLBACK_MODEL) {
      return first.result;
    }
    emit(
      request.listener,
      'ERROR',
      `⚠ 모델 '${model}' 사용 불가(권한 없음 또는 미지원) → '${FALLBACK_MODEL}' 로 대체 실행`,
      first.result.text,
    );
    // 거부된 실행도 세션 파일은 만든다. 같은 id 로 새로 시작하면 "already in use" 로 거부되므로 이어서 실행한다(실측)
    return (await this.runOnce({ request, run, stage, resume: true, model: FALLBACK_MODEL, effort })).result;
  }

  async runOnce(once: Once): Promise<OnceOutcome> {
    const { request, run, stage, resume, model, effort } = once;
    if (run.killed) {
      throw new AgentError('claude(agent) 실패 (exit=중단): 시작하기 전에 중단을 요청받았습니다.');
    }
    const { config, settings } = this.#c.deps;
    const overrides = request.overrides ?? null;
    const source = blank(overrides?.source) ? 'agent' : overrides!.source!.trim();
    const maintain = source === 'maintain';
    // PR 리뷰: 사용자 설정·MCP·스킬 안내를 싣지 않고, 허용 목록은 요청과 무관하게 정해진 것만 쓴다
    const review = stage === 'REVIEW';
    const access = review ? null : (overrides?.access ?? null);
    const permission = access?.permission ?? null;
    const decide = permission?.mode === 'ask' ? permission.decide : null;

    const timeoutMs = positive(overrides?.timeoutMs) ?? stageTimeout(config, stage);
    const maxTurns = positive(overrides?.maxTurns) ?? (stage === 'FIX' && config.fixMaxTurns > 0 ? config.fixMaxTurns : config.maxTurns);
    // 리뷰는 설정과 무관하게 팀 에이전트를 쓰지 않는다
    const teams = review ? false : settings.teams();
    // 플랫폼 관리 세션에는 사용자 MCP 를 싣지 않는다. 판정을 내는 세션(검증 리뷰어·PR 리뷰)에도 싣지 않는다 —
    // 판정이 바깥 서버의 답에 흔들리지 않게, 리뷰가 MCP 로 밖에 쓰지 못하게
    const mcp = maintain || review || stage === 'VERIFY' ? null : (this.#c.deps.mcpFor?.(access?.mcpServers ?? null) ?? null);
    const bypass = permission?.mode === 'bypass';
    // 보내는 내용을 검사할 수 있는 실행에만 싣는다(아래 `guard` 가 거는 조건과 같다)
    const extra = maintain || review || stage === 'VERIFY' || decide !== null || bypass ? null : (request.extraMcp ?? null);
    const mcpEnv = { ...(mcp?.env ?? {}), ...(extra?.env ?? {}) };
    // 리뷰 세션에는 스킬 안내를 싣지 않는다(맞춤 규칙은 규칙 차례의 프롬프트로만 간다)
    const skillNote = review
      ? ''
      : ((await this.#c.deps.skillNote?.(skillStageKey(stage, source), access?.skills ?? [], request.cwd)) ?? '');
    if (run.killed) {
      throw new AgentError('claude(agent) 실패 (exit=중단): 시작하기 전에 중단을 요청받았습니다.');
    }
    const system = [
      (request.systemAppend ?? '').trim(),
      skillNote,
      stageNote(stage),
      mcp === null ? '' : mcp.usageHint + (source === 'workspace' ? '' : MCP_NOTE),
      extra?.note ?? '',
    ]
      .filter((part) => part.trim() !== '')
      .join('\n\n');

    // 작업 디렉터리 밖에서 열어 줄 자리: 부르는 쪽이 준 것 + 스킬 파일(스킬 안내가 읽으라고 한다). PR 리뷰는 작업트리만 읽는다
    const scope: PathScope = review
      ? {}
      : {
          readDirs: [...(request.readDirs ?? []), ...(blank(this.#c.deps.skillsDir) ? [] : [this.#c.deps.skillsDir])],
          writeDirs: request.writeDirs ?? [],
        };
    // Claude Code 의 설정 폴더(넘친 출력 파일 자리): 세션 환경의 CLAUDE_CONFIG_DIR, 없으면 세션 환경의 HOME(없으면 이 프로세스의 홈) 아래
    const sessionBase: Record<string, string> = { ...cleanEnv(this.#c.osEnv()), ...mcpEnv };
    const configDir = sessionBase.CLAUDE_CONFIG_DIR ?? join(sessionBase.HOME ?? homedir(), '.claude');

    const controller = new AbortController();
    const live = request.onTold == null ? null : new LiveInput(request.onTold);
    run.live = live;
    run.stop = () => controller.abort();
    // 리뷰는 요청 전체(여러 차례)의 정보를 이미 두었다 — 차례가 끝나면 그것으로 되돌린다
    const outerInfo = run.info;
    run.info = { model, effort, stage, startedAt: outerInfo?.startedAt ?? this.#c.now() };
    let attempt: ClaudeAttempt;
    try {
      attempt = await runClaudeOnce(
        {
          cwd: request.cwd,
          prompt: request.prompt,
          permissionMode: permissionMode(permission, stage, maintain),
          // 이름만 적은 파일 도구는 작업 디렉터리(와 밖의 자리) 안으로 묶는다 — 이름만 허용하면 밖도 읽히고 써진다(실측)
          allowedTools: review
            ? [...REVIEW_TOOLS]
            : allowList(scopeFileTools(request.allowedTools, scope), [...(mcp?.tools ?? []), ...(extra?.tools ?? [])], decide !== null),
          // 금지 목록은 `tools.ts` 한 곳이다(서브·팀 에이전트를 설정으로 켠다) — core 기본 금지를 더하지 않는다
          disallowedTools: disallowedTools(stage, maintain, settings.subagents(), teams, { runDir: this.#c.deps.runDir }),
          defaultDisallowed: false,
          appendSystemPrompt: system,
          ...(mcp === null && extra === null
            ? {}
            : { mcpServers: { ...(mcp?.servers ?? {}), ...(extra?.servers ?? {}) } as Record<string, McpServerConfig> }),
          // 비밀 변수를 지운 환경에 앱이 일부러 주는 값만 얹는다(MCP 의 `${ENV}` 값, 화면 포트)
          extraEnv: { ...mcpEnv, [DEFAULT_PORT_ENV]: String(this.#c.deps.port) },
          timeoutMs,
          idleTimeoutMs: config.idleTimeoutMs,
          maxTurns,
          model: blank(model) ? null : model,
          effort: blank(effort) ? null : effort,
          signal: controller.signal,
          onActivity: request.listener ?? undefined,
          onRateLimit: (info) => this.#c.deps.usage.notePlan(info),
          // 이슈 에이전트·질의·작업 공간 세션은 사용자·대상 저장소의 Claude Code 설정을 싣는다. PR 리뷰만 떼어 놓는다
          // (2.1.337 실측: `['user']` 만 줘도 사용자 allow 규칙이 `dontAsk` 에서 통해 허용 목록 밖의 `git add -A` 가 돌았다)
          isolated: review,
          // 네이티브 스킬·슬래시 명령을 끈다(스킬은 플랫폼 스킬로 싣는다). 예외는 `/code-review` 를 부르는 리뷰 차례뿐이다
          skills: once.review?.skill === true ? [REVIEW_COMMAND] : null,
          teams,
          // 이슈 에이전트·질의 세션은 사용자의 git·gh 인증을 끊는다(작업 공간·플랫폼 관리는 사용자의 도구를 그대로 쓴다)
          blockCredentials: !(maintain || source === 'workspace'),
          toolDetail: false,
          ask: decide === null ? null : this.#askGate(request, scope, configDir, decide),
          guard: decide !== null || review || bypass ? null : this.#scopeGuard(request, scope, configDir, extra),
          ...(once.review === undefined ? {} : { onMessage: (m: StreamMessage) => once.review!.messages.push(m) }),
          ...(extra === null ? {} : { onMessage: mcpWatch(Object.keys(extra.servers), extra.onTrouble) }),
          ...(resume ? { resumeSessionId: request.sessionId } : { sessionId: request.sessionId }),
        },
        live === null ? this.#c.runnerDeps() : { ...this.#c.runnerDeps(), query: live.wrap(this.#c.query, () => run.killed) },
        { sessionId: request.sessionId, resume, model: blank(model) ? null : model },
      );
    } finally {
      run.stop = null;
      run.live = null;
      live?.close();
      run.info = outerInfo;
    }
    if (attempt.cliVersion !== null) {
      this.#c.cliVersion = attempt.cliVersion;
    }

    // 리뷰는 일의 거의 전부가 포크 안에서 돈다 — 포크의 호출까지 합친 토큰 수를 쓴다
    const result = once.review === undefined ? attempt.result : withModelUsage(attempt.result, attempt.raw);
    // 답 없이 끝난 실행(오류·빈 글·0턴)인가 — 글이 한도 문구와 닮았다는 것만으로는 이때만 한도로 본다
    const noAnswer = unanswered(result);
    const byText = attempt.limit.seen || isLimitText(result.text);
    // 리뷰의 답은 대상 코드를 설명하는 글이라 한도 문구를 인용하기 쉽다(한도 문구를 다루는 코드의 리뷰) — 리뷰 차례는 구조화된 신호
    // (한도 이벤트의 거부·`rate_limit` 오류)만 그대로 믿고, 글 일치는 답 없이 끝났을 때만 한도로 넘긴다
    const limit = once.review === undefined ? byText : attempt.limit.signal || (byText && noAnswer);
    this.#c.deps.usage.record({
      source,
      stage,
      model,
      ref: basename(request.cwd),
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cacheReadTokens: result.cacheReadTokens,
      cacheCreateTokens: result.cacheCreateTokens,
      limitHit: limit,
    });
    // 답이 온 실행의 글(리뷰 원문)은 한도 안내가 아니다 — 리셋 시각을 거기서 읽지 않게 싣지 않는다
    const signal: LimitSignal | null = limit
      ? {
          text: attempt.limit.text ?? (noAnswer && result.text.trim() !== '' ? result.text : 'Claude 구독 사용량 한도'),
          until: attempt.limit.until,
        }
      : null;
    if (once.review !== undefined) {
      // 리뷰 차례는 한도를 던지지 않는다 — 그 차례가 온전했는지를 보고 `review.ts` 가 정한다
      return { result, modelMissing: attempt.modelMissing, limit: signal };
    }
    if (signal !== null && noAnswer) {
      throw new UsageLimitError(signal.text, this.#c.noteLimit(signal), result.toolCalls);
    }
    return { result, modelMissing: attempt.modelMissing, limit: null };
  }

  /**
   * 범위 지킴(3.8.2, PR #46 검수): 허용 목록을 쓰는 세션(`dontAsk`·`acceptEdits` — 분석·수정·검증·질의·플랫폼 관리)의 PreToolUse 훅이
   * 작업 폴더와 연 자리 밖의 파일 도구 호출을 거부한다. 이 세션들은 사용자·대상 저장소의 Claude Code 설정을 함께 싣는데, 그 설정의
   * 이름만 적은 `Read` 허용이나 `additionalDirectories` 가 경로 규칙을 비켜 가기 때문이다(훅의 거부가 설정의 허용보다 앞선다).
   * 설정(`*_TOOLS`)에 일부러 적은 경로 규칙의 자리와 같은 세션의 넘친 출력 파일은 연다. 서브 에이전트·포크의 호출에도 걸린다 —
   * 포크는 바깥 세션과 id 가 다를 수 있어 훅 입력의 `session_id` 도 넘친 출력의 주인으로 본다.
   * PR 리뷰는 걸지 않는다(설정을 싣지 않아 우회 길이 없다), 「바로 실행」도 걸지 않는다(사용자가 고른 전권).
   */
  #scopeGuard(request: RunRequest, scope: PathScope, configDir: string, extra: ExtraMcp | null): ToolGuard {
    const explicit = explicitRuleRoots(request.allowedTools);
    const guard = {
      cwd: request.cwd,
      scope: {
        readDirs: [...(scope.readDirs ?? []), ...(explicit.readDirs ?? [])],
        writeDirs: [...(scope.writeDirs ?? []), ...(explicit.writeDirs ?? [])],
      },
      configDir,
    };
    return (tool, args, sid) => {
      if (extra !== null && Object.keys(extra.servers).some((s) => tool.startsWith(`mcp__${s}__`))) {
        return extra.check(tool, args);
      }
      const sessionIds = sid !== null && sid !== request.sessionId ? [request.sessionId, sid] : [request.sessionId];
      return scopeGuardDecision(tool, args, { ...guard, sessionIds }) === 'deny' ? OUT_OF_SCOPE_REASON : null;
    };
  }

  /**
   * 「확인 후 실행」: 묻지 않는 호출과 세션 안에서만 도는 도구(`ASK_INTERNAL_TOOLS`) 밖의 모든 호출을 사용자에게 묻는다(훅과 콜백은 core).
   * 파일 도구는 경로까지 보고 정한다(작업 디렉터리 밖이면 묻는다 — 3.8.2 전에는 이름만 보고 밖도 묻지 않고 읽혔다). 이 세션의 넘친 출력 파일은 묻지 않는다.
   */
  #askGate(request: RunRequest, scope: PathScope, configDir: string, decide: AskHandler): AskGate {
    const files = askFreeFileTools(request.allowedTools);
    const free = askFreeNames(request.allowedTools);
    const isFree = (tool: string, input: unknown) =>
      free.has(tool) ||
      (files.has(tool) &&
        (fileCallInScope(tool, input, request.cwd, scope) || ownToolResult(tool, input, request.cwd, request.sessionId, configDir)));
    return { isFree, internal: ASK_INTERNAL_TOOLS, decide };
  }
}

function stageTimeout(config: AgentConfig, stage: Stage): number {
  if (stage === 'FIX' && config.fixTimeoutMs > 0) {
    return config.fixTimeoutMs;
  }
  // PR 리뷰도 독립 리뷰어의 상한을 쓴다(차례마다)
  if ((stage === 'VERIFY' || stage === 'REVIEW') && config.reviewerTimeoutMs > 0) {
    return config.reviewerTimeoutMs;
  }
  return config.timeoutMs;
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

function positive(n: number | null | undefined): number | null {
  return n != null && n > 0 ? n : null;
}
