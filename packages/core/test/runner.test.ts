import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, test } from 'bun:test';
import { z } from 'zod';

import { AGENT_TOOLS, DEFAULT_DISALLOWED_TOOLS, mergeDisallowed, OUT_OF_SCOPE_TOOLS, SECRET_READS } from '../src/claude/denied-tools.ts';
import { ClaudeRunError, runClaude } from '../src/claude/runner.ts';
import { AgentError, isSessionMissing, SandboxUnavailableError } from '../src/claude/types.ts';
import { registerSecretKeys } from '../src/platform/child-env.ts';
import { fakeClaude, ok, type Script, type ToolOutcome } from '../src/testing/fake-claude.ts';
import { errorResult, init, result, SESSION, text, toolResult, toolUse, wait } from '../src/testing/messages.ts';
import { request } from './support/runner-request.ts';

/**
 * 실행기(`claude/runner.ts`)의 구성·환경·맞춤 도구·샌드박스·결과. 한도·상한·중단·모델 대체는 `runner-limits.test.ts`.
 * 가짜 SDK(`src/testing/fake-claude.ts`)로 돌린다 — dev `test/agent-engine.test.ts` 와 같은 방식.
 */

describe('기본 구성', () => {
  test('사용자 설정·메모리·슬래시 명령을 싣지 않고, 새 세션을 만든다', async () => {
    const fake = fakeClaude(ok());
    const r = await runClaude(request(), fake.deps);
    const options = fake.calls[0]!.options;
    expect(options).toMatchObject({
      cwd: '/work/research/p1',
      pathToClaudeCodeExecutable: '/fake/claude',
      settingSources: [],
      settings: { autoMemoryEnabled: false },
      strictMcpConfig: true,
      extraArgs: { 'disable-slash-commands': null },
      systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: false },
      sessionId: SESSION,
      allowedTools: ['Read', 'Grep'],
      permissionMode: 'dontAsk',
    });
    expect(options.resume).toBeUndefined();
    expect(options.systemPrompt).not.toHaveProperty('append');
    for (const key of ['model', 'effort', 'maxTurns', 'sandbox', 'mcpServers', 'hooks', 'canUseTool'] as const) {
      expect(options[key], key).toBeUndefined();
    }
    expect(fake.calls[0]!.prompt).toBe('논문을 분석하세요');
    expect(r).toEqual({
      sessionId: SESSION,
      text: '끝났습니다.',
      turns: 2,
      toolCalls: 0,
      durationMs: r.durationMs,
      model: null,
      usage: { input: 10, output: 20, cacheRead: 30, cacheCreate: 40, costUsd: 0.01 },
    });
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
  });

  test('모델·노력·턴 상한·덧붙일 시스템 프롬프트·편집 허용', async () => {
    const fake = fakeClaude(ok());
    const r = await runClaude(
      request({
        model: 'haiku',
        effort: 'low',
        maxTurns: 12,
        appendSystemPrompt: '  기록은 도구로 남기세요.\n',
        permissionMode: 'acceptEdits',
      }),
      fake.deps,
    );
    expect(fake.calls[0]!.options).toMatchObject({
      model: 'haiku',
      effort: 'low',
      maxTurns: 12,
      permissionMode: 'acceptEdits',
      systemPrompt: { type: 'preset', preset: 'claude_code', snapshot: false, append: '기록은 도구로 남기세요.' },
    });
    expect(r.model).toBe('haiku');
  });

  test('빈 값은 주지 않은 것과 같다', async () => {
    const fake = fakeClaude(ok());
    await runClaude(request({ model: ' ', effort: '', maxTurns: 0, appendSystemPrompt: '  ', resumeSessionId: '' }), fake.deps);
    const options = fake.calls[0]!.options;
    expect(options.model).toBeUndefined();
    expect(options.effort).toBeUndefined();
    expect(options.maxTurns).toBeUndefined();
    expect(options.systemPrompt).not.toHaveProperty('append');
    expect(options.sessionId).toBe(SESSION);
  });

  test('이어 쓰기: 준 세션을 resume 으로, 결과의 세션 id 를 돌려준다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init('22222222-2222-4333-8444-555555555555');
      yield result({ session_id: '22222222-2222-4333-8444-555555555555' });
      child.exit(0);
    });
    const r = await runClaude(request({ resumeSessionId: '22222222-2222-4333-8444-555555555555' }), fake.deps);
    expect(fake.calls[0]!.options.resume).toBe('22222222-2222-4333-8444-555555555555');
    expect(fake.calls[0]!.options.sessionId).toBeUndefined();
    expect(r.sessionId).toBe('22222222-2222-4333-8444-555555555555');
  });

  test('비용이 오지 않으면 null', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield result({ total_cost_usd: undefined });
      child.exit(0);
    });
    expect((await runClaude(request(), fake.deps)).usage.costUsd).toBeNull();
  });
});

describe('기본 금지', () => {
  test('기본 금지에 요청의 금지를 더한다(겹치면 한 번)', async () => {
    const fake = fakeClaude(ok());
    await runClaude(request({ disallowedTools: ['WebFetch', 'PowerShell', 'Bash(curl:*)'] }), fake.deps);
    const deny = fake.calls[0]!.options.disallowedTools!;
    expect(deny).toEqual([...DEFAULT_DISALLOWED_TOOLS, 'WebFetch', 'Bash(curl:*)']);
    expect(new Set(deny).size).toBe(deny.length);
    expect(mergeDisallowed(undefined)).toEqual([...DEFAULT_DISALLOWED_TOOLS]);
  });

  test('기본 금지: PowerShell, .env 읽기, 홈의 비밀 자리, sudo, git push, 범위 밖 도구, 서브·팀 에이전트', () => {
    const deny = DEFAULT_DISALLOWED_TOOLS;
    for (const rule of ['PowerShell', 'Read(./.env)', 'Read(**/.env)', 'Read(//**/.env)', 'Bash(sudo:*)', 'Bash(git push:*)']) {
      expect(deny, rule).toContain(rule);
    }
    for (const command of ['cat', 'head', 'tail', 'less', 'more', 'grep', 'sort']) {
      expect(deny).toContain(`Bash(${command} *.env)`);
      expect(deny).toContain(`Bash(${command} *.env *)`);
    }
    // 홈의 비밀 자리 열두 곳(샌드박스 HOME_SECRET_PATHS 와 같은 자리, test/path-rules.test.ts)
    expect(SECRET_READS).toHaveLength(12);
    expect(deny).toEqual(expect.arrayContaining([...SECRET_READS, ...OUT_OF_SCOPE_TOOLS, ...AGENT_TOOLS]));
    expect(AGENT_TOOLS).toEqual(['Agent', 'Task', 'Workflow', 'SendMessage', 'TeamCreate', 'TeamDelete']);
    expect(OUT_OF_SCOPE_TOOLS).toContain('AskUserQuestion');
    // 웹 검색·읽기와 셸은 제품이 고른다(기본으로 막지 않는다)
    for (const open of ['WebFetch', 'WebSearch', 'Bash', 'Read', 'Edit']) {
      expect(deny).not.toContain(open);
    }
  });
});

describe('환경', () => {
  test('앱 비밀을 지우고 세션 값·extraEnv 를 얹은 뒤, 자격 차단을 마지막에 건다', async () => {
    registerSecretKeys('CORE_RUNNER_TEST_SECRET');
    const fake = fakeClaude(ok(), {
      osEnv: {
        PATH: '/bin',
        GITHUB_TOKEN: 'secret',
        CORE_RUNNER_TEST_SECRET: 's',
        GRADLE_OPTS: '-Xmx1g',
        GH_TOKEN: 'gho_user',
        SSH_AUTH_SOCK: '/tmp/agent',
      },
    });
    await runClaude(
      request({
        timeoutMs: 30 * 60_000,
        extraEnv: { PAPER_DIR: '/papers', BASH_DEFAULT_TIMEOUT_MS: '120000', GH_TOKEN: 'gho_from_product' },
      }),
      fake.deps,
    );
    const env = fake.calls[0]!.options.env!;
    expect(env.PATH).toBe('/bin');
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.CORE_RUNNER_TEST_SECRET).toBeUndefined();
    // 세션 값
    expect(env.GRADLE_OPTS).toBe('-Xmx1g -Dorg.gradle.daemon=false');
    expect(env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS).toBe('0');
    expect(env.BASH_MAX_TIMEOUT_MS).toBe(String(29 * 60_000));
    expect(Object.keys(env).some((k) => k.endsWith('_PORT'))).toBe(false);
    // extraEnv 는 세션 값 위에
    expect(env.PAPER_DIR).toBe('/papers');
    expect(env.BASH_DEFAULT_TIMEOUT_MS).toBe('120000');
    // 자격 차단이 마지막: 사용자의 것도, extraEnv 로 준 것도 지운다
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.SSH_AUTH_SOCK).toBeUndefined();
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(env.GIT_SSH_COMMAND).toBe('false');
    expect(env.GH_CONFIG_DIR).toContain('agent-core-gh-');
    // 샌드박스를 요청하지 않았으면 시작 실패 결과 변수를 넣지 않는다
    expect(env.CLAUDE_CODE_STARTUP_FAILURE_RESULTS).toBeUndefined();
  });

  test('OS 환경을 주지 않으면 이 프로세스의 환경을 정리해 쓴다(SDK 에 env 를 반드시 준다)', async () => {
    const fake = fakeClaude(ok(), { osEnv: undefined });
    await runClaude(request(), fake.deps);
    const env = fake.calls[0]!.options.env!;
    expect(env).toBeDefined();
    expect(env.PATH ?? env.Path).toBe(process.env.PATH ?? process.env.Path);
    expect(env.GITHUB_TOKEN).toBeUndefined();
  });
});

describe('맞춤 도구', () => {
  /** 제품이 만드는 앱 안 MCP 서버(실행마다 새로). */
  function researchServer(saved: unknown[]) {
    return createSdkMcpServer({
      name: 'research',
      version: '1.0.0',
      tools: [
        tool(
          'save_paper_analysis',
          '논문 분석을 저장한다',
          { paperId: z.string(), score: z.number().int().min(1).max(5) },
          async (args) => {
            saved.push(args);
            return { content: [{ type: 'text', text: `저장함: ${args.paperId}` }] };
          },
        ),
        tool('fail', '언제나 실패', {}, async () => {
          throw new Error('DB 가 잠겨 있습니다');
        }),
      ],
    });
  }

  test('MCP 서버를 그대로 넘기고, Claude 가 부른 도구의 처리기가 실제로 돈다', async () => {
    const saved: unknown[] = [];
    const events: string[] = [];
    let outcome: ToolOutcome | null = null;
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      outcome = yield* call.useTool('mcp__research__save_paper_analysis', { paperId: 'p1', score: 4 });
      yield result({ result: '분석을 저장했습니다.' });
      child.exit(0);
    });
    const servers = { research: researchServer(saved) };
    const r = await runClaude(
      request({ mcpServers: servers, allowedTools: ['Read', 'mcp__research__save_paper_analysis'], onActivity: (_k, m) => events.push(m) }),
      fake.deps,
    );
    expect(fake.calls[0]!.options.mcpServers).toBe(servers);
    expect(saved).toEqual([{ paperId: 'p1', score: 4 }]);
    expect(outcome).toMatchObject({ allowed: true, isError: false, text: '저장함: p1' });
    expect(r).toMatchObject({ text: '분석을 저장했습니다.', toolCalls: 1 });
    expect(events).toEqual(['mcp__research__save_paper_analysis {"paperId":"p1","score":4}']);
  });

  test('허용 목록에 없거나 금지한 도구는 처리기를 부르지 않는다. 서버 전체 허용(mcp__서버)은 통과', async () => {
    const saved: unknown[] = [];
    const script: Script = async function* (call) {
      const child = call.spawn();
      yield* call.useTool('mcp__research__save_paper_analysis', { paperId: 'p1', score: 1 });
      yield result();
      child.exit(0);
    };
    const notAllowed = fakeClaude(script);
    await runClaude(request({ mcpServers: { research: researchServer(saved) } }), notAllowed.deps);
    expect(notAllowed.calls[0]!.tools[0]).toMatchObject({ allowed: false, isError: true, result: null });

    const denied = fakeClaude(script);
    await runClaude(
      request({
        mcpServers: { research: researchServer(saved) },
        allowedTools: ['mcp__research'],
        disallowedTools: ['mcp__research__save_paper_analysis'],
      }),
      denied.deps,
    );
    expect(denied.calls[0]!.tools[0]!.allowed).toBe(false);
    expect(saved).toEqual([]);

    const whole = fakeClaude(script);
    await runClaude(request({ mcpServers: { research: researchServer(saved) }, allowedTools: ['mcp__research'] }), whole.deps);
    expect(whole.calls[0]!.tools[0]!.allowed).toBe(true);
    expect(saved).toHaveLength(1);
  });

  test('입력 검사에 걸리거나 처리기가 던지면 오류 결과로 세션에 돌려준다', async () => {
    const saved: unknown[] = [];
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield* call.useTool('mcp__research__save_paper_analysis', { paperId: 'p1', score: 9 });
      yield* call.useTool('mcp__research__fail', {});
      yield result();
      child.exit(0);
    });
    await runClaude(request({ mcpServers: { research: researchServer(saved) }, allowedTools: ['mcp__research'] }), fake.deps);
    const [invalid, failed] = fake.calls[0]!.tools;
    expect(invalid).toMatchObject({ allowed: true, isError: true });
    expect(failed).toMatchObject({ allowed: true, isError: true });
    expect(failed!.text).toContain('DB 가 잠겨 있습니다');
    expect(saved).toEqual([]);
  });
});

describe('샌드박스', () => {
  test('주면 켜고, 쓸 수 없을 때 실패하게(failIfUnavailable) 기본값을 둔다. 시작 실패를 결과로 받는다', async () => {
    const fake = fakeClaude(ok());
    const sandbox = {
      network: { allowedDomains: ['pypi.org'] },
      filesystem: { allowWrite: ['/work/research/p1'] },
      autoAllowBashIfSandboxed: true,
    };
    await runClaude(request({ permissionMode: 'acceptEdits', allowedTools: ['Bash'], sandbox }), fake.deps);
    const options = fake.calls[0]!.options;
    expect(options.sandbox).toEqual({ enabled: true, failIfUnavailable: true, ...sandbox });
    expect(options.env!.CLAUDE_CODE_STARTUP_FAILURE_RESULTS).toBe('1');
  });

  test('준 값은 지킨다(failIfUnavailable: false 면 샌드박스 없이도 돈다 — 제품의 선택)', async () => {
    const fake = fakeClaude(ok());
    await runClaude(request({ sandbox: { enabled: true, failIfUnavailable: false } }), fake.deps);
    expect(fake.calls[0]!.options.sandbox).toEqual({ enabled: true, failIfUnavailable: false });
    const none = fakeClaude(ok());
    await runClaude(request({ sandbox: null }), none.deps);
    expect(none.calls[0]!.options.sandbox).toBeUndefined();
  });

  test('샌드박스를 띄울 수 없다는 시작 실패 결과는 SandboxUnavailableError', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield errorResult('error_during_execution', ['Sandbox is required but not available: bubblewrap (bwrap) not found'], {
        num_turns: 0,
        startup_failure_reason: 'sandbox_required_unavailable',
        usage: { input_tokens: 0, output_tokens: 0 },
      });
      child.exit(1);
      throw new Error('Claude Code returned an error result');
    });
    const error = await runClaude(request({ sandbox: { network: { allowedDomains: [] } } }), fake.deps).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(SandboxUnavailableError);
    expect(error).toBeInstanceOf(AgentError);
    expect((error as SandboxUnavailableError).detail).toBe('Sandbox is required but not available: bubblewrap (bwrap) not found');
    expect((error as Error).message).toStartWith('claude(agent) 이 OS·설치에서는 샌드박스를 쓸 수 없어');
  });

  test('결과 없이 stderr 로만 샌드박스 실패를 알려도 알아본다(샌드박스를 요청했을 때만)', async () => {
    const script: Script = async function* (call) {
      const child = call.spawn();
      child.writeStderr('Error: sandbox is required but unavailable on this platform\n');
      await wait(5);
      child.exit(1);
      throw new Error('Claude Code process exited with code 1');
    };
    const sandboxed = await runClaude(request({ sandbox: {} }), fakeClaude(script).deps).catch((x: unknown) => x);
    expect(sandboxed).toBeInstanceOf(SandboxUnavailableError);
    expect((sandboxed as SandboxUnavailableError).detail).toBe('Error: sandbox is required but unavailable on this platform');
    const plain = await runClaude(request(), fakeClaude(script).deps).catch((x: unknown) => x);
    expect(plain).toBeInstanceOf(AgentError);
    expect(plain).not.toBeInstanceOf(SandboxUnavailableError);
  });
});

describe('결과와 실패', () => {
  test('활동 이벤트를 받는 쪽에 넘기고 도구 호출을 센다', async () => {
    const events: [string, string][] = [];
    const fake = fakeClaude(
      ok(
        text('파일을 봅니다.'),
        toolUse('t1', 'Read', { file_path: '/work/research/p1/notes.md' }),
        toolResult('t1', '내용'),
        toolUse('t2', 'Bash', { command: 'ls' }),
        toolResult('t2', 'a\nb'),
      ),
    );
    const r = await runClaude(request({ onActivity: (kind, message) => events.push([kind, message]) }), fake.deps);
    expect(r.toolCalls).toBe(2);
    expect(events).toEqual([
      ['TEXT', '파일을 봅니다.'],
      ['TOOL', 'Read notes.md'],
      ['TOOL', 'Bash ls'],
      ['TOOL_RESULT', '↳ a | b'],
    ]);
  });

  test('오류로 끝난 결과(턴 상한 등)는 그때까지의 토큰을 담은 ClaudeRunError(SDK 가 뒤이어 던지는 예외는 무시)', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      yield errorResult('error_max_turns', ['Reached maximum number of turns (80)'], { num_turns: 80 });
      child.exit(1);
      throw new Error('Claude Code returned an error result: Reached maximum number of turns (80)');
    });
    const error = (await runClaude(request(), fake.deps).catch((x: unknown) => x)) as ClaudeRunError;
    expect(error).toBeInstanceOf(ClaudeRunError);
    expect(error).toBeInstanceOf(AgentError);
    expect(error.aborted).toBe(false);
    expect(error.subtype).toBe('error_max_turns');
    expect(error.message).toBe('claude(agent) 오류로 끝남: (오류) error_max_turns Reached maximum number of turns (80)');
    expect(error.run).toMatchObject({
      sessionId: SESSION,
      turns: 80,
      usage: { input: 10, output: 20, cacheRead: 30, cacheCreate: 40, costUsd: 0.01 },
    });
  });

  test('종료 코드와 stderr 를 오류 글에 싣는다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      child.writeStderr('Error: Session ID abc is already in use.\n');
      await wait(5);
      child.exit(1);
      throw new Error('Claude Code process exited with code 1');
    });
    const error = (await runClaude(request(), fake.deps).catch((x: unknown) => x)) as Error;
    expect(error).toBeInstanceOf(AgentError);
    expect(error.message).toBe('claude(agent) 실패 (exit=1): Error: Session ID abc is already in use. / 마지막 출력: ');
  });

  test('이어 쓸 세션이 없으면 부르는 쪽이 알아보는 글로 던진다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      child.writeStderr('[hook] 경고\n');
      yield errorResult('error_during_execution', [`No conversation found with session ID: ${SESSION}`], { num_turns: 0 });
      child.exit(1);
      throw new Error('Claude Code returned an error result');
    });
    const error = (await runClaude(request({ resumeSessionId: SESSION }), fake.deps).catch((x: unknown) => x)) as Error;
    expect(error.message).toStartWith(`claude(agent) 실패 (exit=1): No conversation found with session ID: ${SESSION} / [hook] 경고`);
    expect(isSessionMissing(error)).toBe(true);
  });

  test('0 으로 끝났는데 결과가 없다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      child.exit(0);
    });
    const error = (await runClaude(request(), fake.deps).catch((x: unknown) => x)) as Error;
    expect(error.message).toStartWith('claude(agent) result 이벤트 없음:  / 마지막 출력: {"type":"system","subtype":"init"');
  });

  test('Claude Code 를 띄우지 못했다', async () => {
    const fake = fakeClaude(async function* (call) {
      call.spawn(null);
      throw new Error('Failed to spawn Claude Code process: spawn /fake/claude ENOENT');
      yield init();
    });
    const error = (await runClaude(request(), fake.deps).catch((x: unknown) => x)) as Error;
    expect(error.message).toBe('claude(agent) 실행 실패: Failed to spawn Claude Code process: spawn /fake/claude ENOENT');
    expect(fake.killed).toEqual([]);
    expect(fake.orphansOf).toEqual([]);
  });

  test('끝난 뒤 남은 자손을 정리한다', async () => {
    const fake = fakeClaude(ok());
    await runClaude(request(), fake.deps);
    expect(fake.orphansOf).toEqual([fake.children[0]!.pid!]);
    expect(fake.killed).toEqual([]);
  });
});
