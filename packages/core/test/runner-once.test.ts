import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, test } from 'bun:test';

import { type AskGate, runClaude, runClaudeOnce, unanswered } from '../src/claude/runner.ts';
import { AgentError } from '../src/claude/types.ts';
import { fakeClaude, FAST_TIMING, ok } from '../src/testing/fake-claude.ts';
import { CLI_VERSION, errorResult, init, rate, result, SESSION, text, toolUse, wait } from '../src/testing/messages.ts';
import { request } from './support/runner-request.ts';

/**
 * 0.3.0 에 더한 실행기 옵션(dev 엔진이 쓰는 것)과 한 차례 실행 `runClaudeOnce`. 주지 않았을 때의 기본 구성은 `runner.test.ts`.
 */

const TARGET = { sessionId: SESSION, resume: false, model: null };

/** 옵션의 첫 PreToolUse 훅. */
function preToolUse(options: Options): HookCallback {
  const hook = options.hooks?.PreToolUse?.[0]?.hooks[0];
  if (hook === undefined) {
    throw new Error('PreToolUse 훅이 없다');
  }
  return hook;
}

function callHook(options: Options, input: Record<string, unknown>): Promise<unknown> {
  return preToolUse(options)({ hook_event_name: 'PreToolUse', ...input } as never, undefined, { signal: new AbortController().signal });
}

describe('dev 엔진용 옵션', () => {
  test('격리를 끄면 사용자·프로젝트 설정과 자동 메모리를 SDK 기본대로 둔다', async () => {
    const fake = fakeClaude(ok());
    await runClaude(request({ isolated: false }), fake.deps);
    const options = fake.calls[0]!.options;
    expect(options.settingSources).toBeUndefined();
    expect(options.settings).toBeUndefined();
    expect(options.strictMcpConfig).toBe(true);
  });

  test('스킬을 주면 슬래시 명령을 끄지 않고 그 스킬만 연다', async () => {
    const fake = fakeClaude(ok());
    await runClaude(request({ skills: ['code-review'] }), fake.deps);
    const options = fake.calls[0]!.options;
    expect(options.skills).toEqual(['code-review']);
    expect(options.extraArgs).toBeUndefined();
  });

  test('팀 허용, 인증 유지: 세션 환경에 팀 끄기와 자격 차단을 넣지 않는다', async () => {
    const fake = fakeClaude([ok(), ok()]);
    await runClaude(request(), fake.deps);
    await runClaude(request({ teams: true, blockCredentials: false }), fake.deps);
    const [blocked, kept] = fake.calls.map((c) => c.options.env ?? {});
    expect(blocked!.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS).toBe('0');
    expect(blocked!.GIT_TERMINAL_PROMPT).toBe('0');
    expect(kept!.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS).toBeUndefined();
    expect(kept!.GIT_TERMINAL_PROMPT).toBeUndefined();
    expect(kept!.GH_CONFIG_DIR).toBeUndefined();
  });

  test('기본 금지를 끄면 요청의 금지 목록만 쓴다', async () => {
    const fake = fakeClaude([ok(), ok()]);
    await runClaude(request({ disallowedTools: ['Bash(rm:*)'] }), fake.deps);
    await runClaude(request({ disallowedTools: ['Bash(rm:*)'], defaultDisallowed: false }), fake.deps);
    expect(fake.calls[0]!.options.disallowedTools).toContain('Agent');
    expect(fake.calls[1]!.options.disallowedTools).toEqual(['Bash(rm:*)']);
  });

  test('묻지 않고 전부 실행: bypassPermissions 와 그 허락을 함께 준다', async () => {
    const fake = fakeClaude(ok());
    await runClaude(request({ permissionMode: 'bypassPermissions' }), fake.deps);
    expect(fake.calls[0]!.options).toMatchObject({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true });
  });

  test('새 세션의 id 를 줄 수 있고, 이어 쓰기가 있으면 그것이 이긴다', async () => {
    const fake = fakeClaude([ok(), ok()]);
    await runClaude(request({ sessionId: 'given-id' }), fake.deps);
    await runClaude(request({ sessionId: 'given-id', resumeSessionId: 'old-id' }), fake.deps);
    expect(fake.calls[0]!.options.sessionId).toBe('given-id');
    expect(fake.calls[1]!.options).toMatchObject({ resume: 'old-id' });
    expect(fake.calls[1]!.options.sessionId).toBeUndefined();
  });

  test('도구 상세를 끄면 TOOL 의 detail 은 null 이고 인자 셋으로 부른다(dev 화면 꼴)', async () => {
    const events: unknown[][] = [];
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      yield toolUse('t1', 'Read', { file_path: '/work/research/p1/a.md' });
      yield result();
      child.exit(0);
    });
    await runClaude(request({ toolDetail: false, onActivity: (...args) => events.push(args) }), fake.deps);
    expect(events.find((e) => e[0] === 'TOOL')).toEqual(['TOOL', 'Read a.md', null]);
  });

  test('스트림 메시지를 그대로 넘긴다(받는 쪽의 예외는 무시)', async () => {
    const seen: unknown[] = [];
    const fake = fakeClaude(ok());
    await runClaude(
      request({
        onMessage: (m) => {
          seen.push(m.type);
          throw new Error('받는 쪽 오류');
        },
      }),
      fake.deps,
    );
    expect(seen).toContain('result');
  });
});

describe('범위 지킴(guard)', () => {
  test('글을 돌려주면 그 이유로 거부하고, null 이면 손대지 않는다. 훅 입력의 세션 id 를 넘긴다', async () => {
    const asked: unknown[] = [];
    const fake = fakeClaude(ok());
    await runClaude(
      request({
        guard: (tool, input, sid) => {
          asked.push([tool, input, sid]);
          return tool === 'Read' ? '작업 폴더 밖입니다' : null;
        },
      }),
      fake.deps,
    );
    const options = fake.calls[0]!.options;
    expect(options.canUseTool).toBeUndefined();
    expect(await callHook(options, { tool_name: 'Read', tool_input: { file_path: '/etc/x' }, session_id: 'fork-1' })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: '작업 폴더 밖입니다' },
    });
    expect(await callHook(options, { tool_name: 'Grep', tool_input: {} })).toEqual({});
    expect(asked).toEqual([
      ['Read', { file_path: '/etc/x' }, 'fork-1'],
      ['Grep', {}, null],
    ]);
  });

  test('guard 와 ask 를 함께 주면 띄우기 전에 던진다', async () => {
    const fake = fakeClaude(ok());
    const ask: AskGate = { isFree: () => true, decide: async () => ({ allow: true }) };
    expect(runClaude(request({ guard: () => null, ask }), fake.deps)).rejects.toThrow(TypeError);
    expect(fake.calls).toHaveLength(0);
  });
});

describe('확인 후 실행(ask)', () => {
  const gate = (decide: AskGate['decide']): AskGate => ({
    isFree: (tool) => tool === 'Grep',
    internal: new Set(['TodoWrite']),
    decide,
  });

  test('허용 목록을 비우고, 훅은 묻지 않는 호출과 안쪽 도구 밖을 「묻기」로 돌린다', async () => {
    const fake = fakeClaude(ok());
    await runClaude(request({ permissionMode: 'default', ask: gate(async () => ({ allow: true })) }), fake.deps);
    const options = fake.calls[0]!.options;
    expect(options.allowedTools).toEqual([]);
    expect(options.permissionMode).toBe('default');
    expect(await callHook(options, { tool_name: 'Grep', tool_input: {} })).toEqual({});
    expect(await callHook(options, { tool_name: 'TodoWrite', tool_input: {} })).toEqual({});
    expect(await callHook(options, { tool_name: 'Bash', tool_input: { command: 'ls' } })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: '실행 전 확인' },
    });
  });

  test('canUseTool: 묻지 않는 호출은 바로 허용, 나머지는 답대로, 답을 못 받으면 거부', async () => {
    const replies = [{ allow: true }, { allow: false, message: '지우지 마세요' }, { allow: false }];
    let calls = 0;
    const fake = fakeClaude(ok());
    await runClaude(
      request({
        permissionMode: 'default',
        ask: gate(async (tool, _input, context) => {
          expect(context.toolUseId).toBe('tu-1');
          calls++;
          const reply = replies.shift();
          if (reply === undefined) {
            throw new Error('창이 닫혔다');
          }
          return reply;
        }),
      }),
      fake.deps,
    );
    const canUse = fake.calls[0]!.options.canUseTool!;
    const ctx = { signal: new AbortController().signal, toolUseID: 'tu-1' } as Parameters<typeof canUse>[2];
    expect(await canUse('Grep', { pattern: 'x' }, ctx)).toEqual({ behavior: 'allow', updatedInput: { pattern: 'x' } });
    expect(calls).toBe(0);
    expect(await canUse('Bash', { command: 'ls' }, ctx)).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } });
    expect(await canUse('Bash', { command: 'rm a' }, ctx)).toEqual({
      behavior: 'deny',
      message: '사용자가 허용하지 않았습니다: 지우지 마세요',
    });
    expect(await canUse('Bash', { command: 'rm b' }, ctx)).toEqual({
      behavior: 'deny',
      message: '사용자가 이 작업을 허용하지 않았습니다.',
    });
    expect(await canUse('Bash', { command: 'rm c' }, ctx)).toEqual({
      behavior: 'deny',
      message: '확인을 받지 못해 실행하지 않았습니다: 창이 닫혔다',
    });
  });

  test('답을 기다리는 동안은 무응답 상한을 세지 않는다', async () => {
    const fake = fakeClaude(
      async function* (call) {
        const child = call.spawn();
        yield init();
        const canUse = call.options.canUseTool!;
        // 무응답 상한(30ms)보다 오래 기다리는 확인
        await canUse('Bash', { command: 'ls' }, { signal: new AbortController().signal, toolUseID: 't1' } as never);
        yield result();
        child.exit(0);
      },
      { timing: FAST_TIMING },
    );
    const r = await runClaude(
      request({
        permissionMode: 'default',
        idleTimeoutMs: 30,
        ask: gate(async () => {
          await wait(150);
          return { allow: true };
        }),
      }),
      fake.deps,
    );
    expect(r.text).toBe('끝났습니다.');
  });
});

describe('runClaudeOnce', () => {
  test('오류 결과를 던지지 않고 돌려주며, 모델 대체를 하지 않는다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      yield errorResult('error_max_turns', ['Reached maximum number of turns (80)'], { num_turns: 80 });
      child.exit(1);
      throw new Error('Claude Code returned an error result');
    });
    const attempt = await runClaudeOnce(request(), fake.deps, { ...TARGET, model: 'haiku' });
    expect(fake.calls).toHaveLength(1);
    expect(attempt.result.error).toBe(true);
    expect(attempt.subtype).toBe('error_max_turns');
    expect(attempt.cliVersion).toBe(CLI_VERSION);
    expect(attempt.run).toMatchObject({ sessionId: SESSION, model: 'haiku', turns: 80 });
    expect(attempt.aborted).toBe(false);
    expect(unanswered(attempt.result)).toBe(true);
  });

  test('한도 신호를 던지지 않고 싣는다(답이 온 실행도)', async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield rate('rejected', resetsAt);
      yield text('리뷰 결과입니다.');
      yield result({ result: '리뷰 결과입니다.' });
      child.exit(0);
    });
    const attempt = await runClaudeOnce(request(), fake.deps, TARGET);
    expect(attempt.limit).toEqual({ seen: true, signal: true, text: null, until: new Date(resetsAt * 1000) });
    expect(unanswered(attempt.result)).toBe(false);
  });

  test('끼어들기로 멈춰 결과가 오면 aborted 로 싣고 던지지 않는다. 시작 전의 중단은 던진다', async () => {
    const controller = new AbortController();
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      yield toolUse('t1', 'Bash', { command: 'python train.py' });
      await call.interrupted;
      yield errorResult('error_during_execution', [], { num_turns: 3 });
      child.exit(1);
      throw new Error('Claude Code returned an error result');
    });
    const running = runClaudeOnce(request({ signal: controller.signal }), fake.deps, TARGET);
    await wait(15);
    controller.abort();
    const attempt = await running;
    expect(attempt.aborted).toBe(true);
    expect(attempt.run).toMatchObject({ turns: 3, toolCalls: 1 });
    const error = (await runClaudeOnce(request({ signal: controller.signal }), fake.deps, TARGET).catch((x: unknown) => x)) as AgentError;
    expect(error).toBeInstanceOf(AgentError);
    expect(error.aborted).toBe(true);
  });
});
