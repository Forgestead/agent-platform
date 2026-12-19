import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import type { McpServerConfig, Options } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { mergeDisallowed } from '../claude/denied-tools.ts';
import type { ClaudeRunRequest, ClaudeRunResult, RunnerDeps } from '../claude/runner.ts';
import { RunStream, type StreamMessage } from '../claude/stream.ts';
import { init, type Message, result, SESSION, toolResult, toolUse } from './messages.ts';

/**
 * 제품 시험용 가짜 Claude Agent SDK. 실제 Claude Code 를 띄우지 않고 대본(`Script`)대로 스트림 메시지를 낸다.
 *
 * - {@link fakeClaude}: 실행기(`runClaude`)에 넣을 `deps`(가짜 `query`·자식 띄우기·트리 죽이기). 실행기가 SDK 에 넘긴 옵션
 *   (`calls[i].options` — 금지 목록, `cleanEnv` 로 만든 환경, 샌드박스, MCP 서버)을 그대로 볼 수 있다.
 * - {@link FakeCall.useTool}: 「Claude 가 맞춤 도구를 이 입력으로 불렀다」를 흉내 낸다 — `options.mcpServers` 의 앱 안 MCP 서버
 *   (`createSdkMcpServer`)의 처리기를 MCP 클라이언트로 실제로 부르고(입력 검사 포함), 그 결과를 tool_result 로 낸다.
 * - {@link fakeRunner}: 실행기 자체를 바꿔 끼우는 더 간단한 가짜(서비스 시험용). 응답 함수가 `tools.call` 로 처리기를 부른다.
 * - {@link callSdkTool}: 앱 안 MCP 서버의 도구를 바로 부른다.
 *
 * 앱 안 MCP 서버 인스턴스는 한 번에 한 연결만 받는다(MCP SDK: "Already connected"). 실제 SDK 도 실행마다 연결하므로,
 * 제품은 실행마다 `createSdkMcpServer` 로 새 서버를 만들어 넘긴다. 같은 인스턴스로 부르는 도구 호출은 여기서 차례로 돈다.
 */

export type { Message } from './messages.ts';

/** SDK 가 띄운 자식 프로세스 흉내. `exit` 로 끝낸다. */
export class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;
  exitCode: number | null = null;

  constructor(readonly pid: number | undefined) {
    super();
  }

  kill(): boolean {
    this.killed = true;
    return true;
  }

  /** stderr 에 글을 쓴다(실행기가 오류 글에 싣는다). */
  writeStderr(text: string): void {
    this.stderr.write(text);
  }

  exit(code: number | null, signal: string | null = null): void {
    this.exitCode = code;
    this.emit('exit', code, signal);
  }
}

/** 맞춤 도구 호출 한 번의 결과. */
export interface ToolOutcome {
  readonly id: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
  /** 권한 규칙(금지·허용 목록·권한 방식)을 통과했는지. false 면 처리기를 부르지 않았다. */
  readonly allowed: boolean;
  /** 처리기의 결과(부르지 않았으면 null). */
  readonly result: CallToolResult | null;
  /** tool_result 로 낸 글. */
  readonly text: string;
  readonly isError: boolean;
}

export interface FakeCall {
  readonly prompt: string;
  /** 실행기가 SDK 에 넘긴 옵션(그대로). */
  readonly options: Options;
  /** 프로세스를 띄운다(SDK 가 하는 일). 없으면 다음 번호, 숫자면 그 pid, `null` 이면 pid 없는 자식(띄우지 못한 것처럼). 이 호출에만 적용된다. */
  spawn(pid?: number | null): FakeChild;
  /** 중단될 때까지 기다리다 SDK 처럼 예외로 끝난다. */
  untilAborted(): Promise<never>;
  /** `interrupt()` 가 불릴 때까지 기다린다. */
  readonly interrupted: Promise<void>;
  /**
   * 맞춤 도구 호출을 흉내 낸다: tool_use 를 내고, 권한이 있으면 앱 안 MCP 서버의 처리기를 불러 tool_result 를 낸다.
   * 대본에서 `const outcome = yield* call.useTool('mcp__research__save_paper_analysis', { … })` 로 쓴다.
   */
  useTool(name: string, input: Record<string, unknown>, id?: string): AsyncGenerator<Message, ToolOutcome>;
  /** 이 호출에서 흉내 낸 도구 호출들. */
  readonly tools: readonly ToolOutcome[];
}

export type Script = (call: FakeCall) => AsyncGenerator<Message>;

export interface FakeClaude {
  /** `runClaude(request, fake.deps)` 로 넘긴다. */
  readonly deps: RunnerDeps;
  /** 실행마다 하나(모델 대체 실행은 둘). */
  readonly calls: FakeCall[];
  readonly children: FakeChild[];
  /** 트리를 죽인 pid. */
  readonly killed: number[];
  /** 끝난 뒤 남은 자손 정리를 부른 pid. */
  readonly orphansOf: number[];
}

/** 시험의 짧은 시간 값(dev 엔진 시험과 같다). */
export const FAST_TIMING = { tickMs: 5, killGraceMs: 40, stopGraceMs: 60, resultGraceMs: 40 } as const;

/** 시험의 OS 환경: 앱 비밀(`GITHUB_TOKEN`)이 든 환경 — 실행기가 지우는지 본다. */
export const FAKE_OS_ENV: Readonly<Record<string, string>> = { PATH: '/bin', GITHUB_TOKEN: 'secret', GRADLE_OPTS: '-Xmx1g' };

/**
 * 가짜 SDK. 실행마다 대본을 차례로 쓴다(대본보다 실행이 많으면 마지막 대본을 다시 쓴다).
 * `extra` 로 실행기 의존(`now`·`timing`·`osEnv` 등)을 덮는다.
 */
export function fakeClaude(scripts: Script | Script[], extra: Partial<RunnerDeps> = {}): FakeClaude {
  const list = Array.isArray(scripts) ? scripts : [scripts];
  const calls: FakeCall[] = [];
  const children: FakeChild[] = [];
  const killed: number[] = [];
  const orphansOf: number[] = [];
  let nextPid = 1000;
  /** 이번 `call.spawn(pid)` 이 정한 pid(그 호출에만 쓴다). undefined 면 다음 번호. */
  let spawnPid: number | null | undefined;

  const deps: RunnerDeps = {
    executable: '/fake/claude',
    osEnv: FAKE_OS_ENV,
    timing: FAST_TIMING,
    newId: () => SESSION,
    spawn: () => {
      const pid = spawnPid === undefined ? ++nextPid : spawnPid;
      spawnPid = undefined;
      const child = new FakeChild(pid ?? undefined);
      children.push(child);
      return child as never;
    },
    killTree: async (pid) => {
      killed.push(pid);
      children.find((c) => c.pid === pid)?.exit(null, 'SIGKILL');
    },
    killOrphansOf: async (pid) => {
      orphansOf.push(pid);
    },
    query: ({ prompt, options }) => {
      const script = list[Math.min(calls.length, list.length - 1)]!;
      const interrupted = Promise.withResolvers<void>();
      const signal = options.abortController!.signal;
      const tools: ToolOutcome[] = [];
      // 도구 id 는 부를 때 바로 정한다. `tools` 는 결과가 온 뒤에 늘어나 그 길이로 세면 먼저 만든 호출끼리 id 가 겹친다
      let seq = 0;
      const call: FakeCall = {
        prompt,
        options,
        spawn: (pid) => {
          spawnPid = pid;
          try {
            return options.spawnClaudeCodeProcess!({ command: '/fake/claude', args: [], env: {}, signal }) as unknown as FakeChild;
          } finally {
            spawnPid = undefined;
          }
        },
        untilAborted: () =>
          new Promise<never>((_, reject) => {
            const fail = () => reject(new Error(ABORTED));
            if (signal.aborted) {
              fail();
            } else {
              signal.addEventListener('abort', fail);
            }
          }),
        interrupted: interrupted.promise,
        useTool: (name, input, id) => {
          const n = ++seq;
          return useTool(options, tools, name, input, id ?? `tool-${n}`);
        },
        tools,
      };
      calls.push(call);
      return Object.assign(script(call), { interrupt: async () => interrupted.resolve() });
    },
    ...extra,
  };
  return { deps, calls, children, killed, orphansOf };
}

/** SDK 가 중단될 때 던지는 글. */
export const ABORTED = 'Claude Code process aborted by user';

/** 정상 실행 대본: 프로세스를 띄우고, init → `messages` → 성공 result 를 내고, 0 으로 끝난다. */
export const ok = (...messages: Message[]): Script =>
  async function* (call) {
    const child = call.spawn();
    yield init();
    yield* messages;
    yield result();
    child.exit(0);
  };

/**
 * 맞춤 도구를 부르고 끝나는 대본: init → 도구 호출들(차례로) → 성공 result(글 `text`) → 0 으로 끝.
 * 예: `fakeClaude(callsTools([['mcp__research__add_todo', { text: '읽기' }]], '정리했습니다.'))`.
 */
export const callsTools = (uses: readonly (readonly [string, Record<string, unknown>])[], text = '끝났습니다.'): Script =>
  async function* (call) {
    const child = call.spawn();
    yield init();
    for (const [name, input] of uses) {
      yield* call.useTool(name, input);
    }
    yield result({ result: text });
    child.exit(0);
  };

async function* useTool(
  options: Pick<Options, 'allowedTools' | 'disallowedTools' | 'permissionMode' | 'mcpServers'>,
  tools: ToolOutcome[],
  name: string,
  input: Record<string, unknown>,
  id: string,
): AsyncGenerator<Message, ToolOutcome> {
  yield toolUse(id, name, input);
  let outcome: ToolOutcome;
  const denied = deniedReason(name, options);
  if (denied !== null) {
    outcome = { id, name, input, allowed: false, result: null, text: denied, isError: true };
  } else {
    const called = await callSdkTool(options.mcpServers, name, input);
    outcome = { id, name, input, allowed: true, result: called, text: textOf(called.content), isError: called.isError === true };
  }
  tools.push(outcome);
  yield toolResult(id, outcome.result?.content ?? outcome.text, outcome.isError);
  return outcome;
}

/**
 * Claude Code 의 권한 판단 흉내: 금지 목록이 먼저, 그다음 권한 방식(`bypassPermissions` 면 통과), 그다음 허용 목록.
 * 통과면 null, 아니면 거부 글. 규칙은 도구 이름 그대로, `mcp__<서버>`(그 서버 전부), `mcp__<서버>__*` 를 알아본다.
 */
export function deniedReason(name: string, options: Pick<Options, 'allowedTools' | 'disallowedTools' | 'permissionMode'>): string | null {
  if ((options.disallowedTools ?? []).some((rule) => matchesRule(rule, name))) {
    return `Permission to use ${name} has been denied (fake-claude: 금지 목록).`;
  }
  if (options.permissionMode === 'bypassPermissions' || (options.allowedTools ?? []).some((rule) => matchesRule(rule, name))) {
    return null;
  }
  return `Permission to use ${name} has been denied (fake-claude: 허용 목록에 없음).`;
}

/** 도구 결과의 글 블록을 줄바꿈으로 잇는다(그림 등은 버린다). */
function textOf(content: CallToolResult['content']): string {
  return content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
}

function matchesRule(rule: string, name: string): boolean {
  if (rule === name) {
    return true;
  }
  if (!rule.startsWith('mcp__') || rule.includes('(')) {
    return false;
  }
  const prefix = rule.endsWith('__*') ? rule.slice(0, -1) : `${rule}__`;
  return name.startsWith(prefix);
}

/** 같은 서버 인스턴스로 부르는 호출을 차례로 돌린다(한 번에 한 연결). */
const chains = new WeakMap<McpServer, Promise<unknown>>();

/**
 * 앱 안 MCP 서버(`createSdkMcpServer` 결과)의 도구를 부른다. `name` 은 `mcp__<서버 키>__<도구>` 다.
 * 처리기가 던지거나 입력 검사에 걸리면 오류 결과(`isError: true`)로 돌려준다. 그런 서버나 도구가 없으면 던진다(대본 실수).
 */
export async function callSdkTool(
  servers: Record<string, McpServerConfig> | undefined,
  name: string,
  input: Record<string, unknown>,
): Promise<CallToolResult> {
  const found = findServer(servers, name);
  if (found === null) {
    throw new Error(
      `fake-claude: '${name}' 을 처리할 앱 안 MCP 서버가 없습니다(mcpServers: ${Object.keys(servers ?? {}).join(', ') || '없음'}).`,
    );
  }
  const { instance, tool } = found;
  const previous = chains.get(instance) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => callOnce(instance, tool, input));
  chains.set(instance, next);
  return next;
}

function findServer(servers: Record<string, McpServerConfig> | undefined, name: string): { instance: McpServer; tool: string } | null {
  if (!name.startsWith('mcp__')) {
    return null;
  }
  const rest = name.slice('mcp__'.length);
  // 서버 이름에 `_` 가 들어갈 수 있다 — 가장 긴 이름부터 맞춘다
  const keys = Object.keys(servers ?? {}).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const config = servers![key]!;
    if (rest.startsWith(`${key}__`) && config.type === 'sdk' && 'instance' in config) {
      return { instance: config.instance, tool: rest.slice(key.length + 2) };
    }
  }
  return null;
}

async function callOnce(instance: McpServer, tool: string, input: Record<string, unknown>): Promise<CallToolResult> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await instance.connect(serverSide);
  const client = new Client({ name: 'fake-claude', version: '0.0.0' });
  try {
    await client.connect(clientSide);
    return (await client.callTool({ name: tool, arguments: input })) as CallToolResult;
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }] };
  } finally {
    // 클라이언트를 닫으면 짝인 서버 쪽 연결도 닫혀 다음 호출이 다시 붙을 수 있다
    await client.close();
    await instance.close().catch(() => undefined);
  }
}

// ---------------------------------------------------------------- 실행기 가짜

/** {@link fakeRunner} 의 응답 함수가 받는 도구. */
export interface FakeTools {
  /**
   * 요청의 맞춤 도구를 부른다. 실행기처럼 요청의 금지 목록에 기본 금지(`DEFAULT_DISALLOWED_TOOLS`)를 더해 허용 목록, 권한 방식과
   * 함께 판단한다 — 거부면 처리기를 부르지 않는다.
   */
  call(name: string, input: Record<string, unknown>): Promise<ToolOutcome>;
  /** 지금까지 부른 도구. */
  readonly calls: readonly ToolOutcome[];
}

export type FakeReply = Partial<Omit<ClaudeRunResult, 'usage'>> & { readonly usage?: Partial<ClaudeRunResult['usage']> };

export interface FakeRunner {
  /** `runClaude` 대신 넘긴다. 응답 함수가 던지면(`UsageLimitError` 등) 그대로 던진다. */
  run(request: ClaudeRunRequest): Promise<ClaudeRunResult>;
  readonly requests: ClaudeRunRequest[];
}

/**
 * 실행기 가짜. 요청을 모으고, 응답 함수가 돌려준 값으로 결과를 채운다(없으면 기본: 세션은 이어 쓴 id 또는 {@link SESSION},
 * 글 「끝났습니다.」, 토큰 0, 비용 null).
 *
 * 도구 호출은 가짜 SDK({@link fakeClaude})와 같은 tool_use, tool_result 메시지를 실행기의 스트림 해석기(`RunStream`, 도구 상세 켬)에
 * 넣어 요청의 `onActivity` 로 낸다. 그래서 활동 이벤트가 실행기와 같다: TOOL 은 늘, TOOL_RESULT 는 오류일 때
 * (`⚠ <도구> 오류: <첫 두 줄>`)만 — 실행기는 성공한 맞춤 도구의 결과를 알리지 않는다.
 */
export function fakeRunner(
  respond: (request: ClaudeRunRequest, tools: FakeTools) => FakeReply | void | Promise<FakeReply | void> = () => {},
): FakeRunner {
  const requests: ClaudeRunRequest[] = [];
  return {
    requests,
    run: async (request) => {
      requests.push(request);
      const calls: ToolOutcome[] = [];
      // 도구 id 는 부를 때 바로 정한다. `calls` 는 결과가 온 뒤에 늘어나 동시에 부르면 그 길이로 센 id 가 겹친다
      // (그러면 스트림 해석기의 id -> 이름 표가 덮여 오류가 다른 도구 이름으로 나온다)
      let seq = 0;
      // 실행기(`buildOptions`)와 같이 기본 금지를 더한다
      const options = {
        allowedTools: [...request.allowedTools],
        disallowedTools: mergeDisallowed(request.disallowedTools),
        permissionMode: request.permissionMode,
        ...(request.mcpServers === undefined ? {} : { mcpServers: request.mcpServers }),
      };
      const stream = new RunStream(request.cwd, request.onActivity ?? null, Date.now, () => {}, { toolDetail: true });
      const tools: FakeTools = {
        calls,
        call: async (name, input) => {
          const steps = useTool(options, calls, name, input, `tool-${++seq}`);
          for (;;) {
            const step = await steps.next();
            if (step.done === true) {
              return step.value;
            }
            stream.handle(step.value as StreamMessage);
          }
        },
      };
      const reply = (await respond(request, tools)) ?? {};
      // 빈 글·공백은 실행기처럼 「없음」으로 본다(새 세션 id, 모델 null)
      return {
        sessionId: reply.sessionId ?? (blank(request.resumeSessionId) ? SESSION : request.resumeSessionId.trim()),
        text: reply.text ?? '끝났습니다.',
        turns: reply.turns ?? 1,
        toolCalls: reply.toolCalls ?? calls.length,
        durationMs: reply.durationMs ?? 0,
        model: reply.model ?? (blank(request.model) ? null : request.model.trim()),
        usage: { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, costUsd: null, ...reply.usage },
      };
    },
  };
}

function blank(s: string | null | undefined): s is null | undefined | '' {
  return s == null || s.trim() === '';
}
