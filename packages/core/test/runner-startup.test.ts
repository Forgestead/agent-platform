import { describe, expect, test } from 'bun:test';

import { runClaude } from '../src/claude/runner.ts';
import type { ActivityMeta } from '../src/claude/types.ts';
import { AgentError, isSessionMissing, SandboxUnavailableError } from '../src/claude/types.ts';
import { fakeClaude, ok, type Script } from '../src/testing/fake-claude.ts';
import { errorResult, init, result, SESSION, toolResult, toolUse, wait } from '../src/testing/messages.ts';
import { request } from './support/runner-request.ts';

/**
 * 실행기의 샌드박스 기본값·시작 실패 판정·Bash 상한·도구 상세(검수 지적의 회귀 시험). 그 밖의 구성·결과는 `runner.test.ts`.
 */

describe('샌드박스 기본값', () => {
  test('enabled·failIfUnavailable 이 undefined 로 와도 기본값(true)을 둔다. 준 false 는 지킨다', async () => {
    const fake = fakeClaude(ok());
    await runClaude(request({ sandbox: { enabled: undefined, failIfUnavailable: undefined, autoAllowBashIfSandboxed: true } }), fake.deps);
    expect(fake.calls[0]!.options.sandbox).toEqual({ enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true });
    const off = fakeClaude(ok());
    await runClaude(request({ sandbox: { enabled: false, failIfUnavailable: false } }), off.deps);
    expect(off.calls[0]!.options.sandbox).toEqual({ enabled: false, failIfUnavailable: false });
  });
});

describe('샌드박스를 쓸 수 없다는 판정', () => {
  test('실행 중(init·도구 호출 뒤)에 죽은 프로세스의 stderr 가 샌드박스를 말해도 일반 실패다', async () => {
    const script: Script = async function* (call) {
      const child = call.spawn();
      yield init();
      yield toolUse('t1', 'Bash', { command: 'touch ~/x' });
      child.writeStderr('sandbox: deny file-write-create /Users/me/x\n');
      await wait(5);
      child.exit(1);
      throw new Error('Claude Code process exited with code 1');
    };
    const error = await runClaude(request({ sandbox: {} }), fakeClaude(script).deps).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(AgentError);
    expect(error).not.toBeInstanceOf(SandboxUnavailableError);
    expect((error as Error).message).toContain('sandbox: deny file-write-create');
  });

  test('init 뒤 0턴 오류 결과의 글이 샌드박스를 말해도 이유(startup_failure_reason)가 없으면 일반 실패다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      yield errorResult('error_during_execution', ['Operation blocked by sandbox policy'], { num_turns: 0 });
      child.exit(1);
      throw new Error('Claude Code returned an error result');
    });
    const error = await runClaude(request({ sandbox: {} }), fake.deps).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(AgentError);
    expect(error).not.toBeInstanceOf(SandboxUnavailableError);
  });

  test('시작 실패 이유(sandbox_required_unavailable)가 오면 init 뒤여도 SandboxUnavailableError', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      yield errorResult('error_during_execution', ['Sandbox is required but not available'], {
        num_turns: 0,
        startup_failure_reason: 'sandbox_required_unavailable',
      });
      child.exit(1);
      throw new Error('Claude Code returned an error result');
    });
    const error = await runClaude(request({ sandbox: {} }), fake.deps).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(SandboxUnavailableError);
  });
});

describe('이어 쓸 세션이 없다는 판정', () => {
  test('시작 실패 이유 resume_target_not_found 도 부르는 쪽이 알아보는 글(isSessionMissing)로 던진다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield errorResult('error_during_execution', ['Could not resume: target session is gone'], {
        num_turns: 0,
        startup_failure_reason: 'resume_target_not_found',
      });
      child.exit(1);
      throw new Error('Claude Code returned an error result');
    });
    // 샌드박스를 켠 실행(시작 실패를 결과로 받는다)이어도 샌드박스 실패로 보지 않는다
    const error = (await runClaude(request({ resumeSessionId: SESSION, sandbox: {} }), fake.deps).catch((x: unknown) => x)) as Error;
    expect(error).not.toBeInstanceOf(SandboxUnavailableError);
    expect(error.message).toContain('No conversation found (resume_target_not_found): Could not resume: target session is gone');
    expect(isSessionMissing(error)).toBe(true);
  });
});

describe('Bash 도구 상한', () => {
  test('전체 상한을 끄면(0 이하) Bash 상한은 최대(50분), 주면 상한 1분 전까지(10분~50분)', async () => {
    const env = async (timeoutMs: number) => {
      const fake = fakeClaude(ok());
      await runClaude(request({ timeoutMs }), fake.deps);
      return fake.calls[0]!.options.env!.BASH_MAX_TIMEOUT_MS;
    };
    expect(await env(0)).toBe('3000000');
    expect(await env(-1)).toBe('3000000');
    expect(await env(31 * 60_000)).toBe(String(30 * 60_000));
    expect(await env(60_000)).toBe('600000');
  });
});

describe('도구 상세(실행기는 켠다)', () => {
  test('TOOL detail 에 도구 id·이름·전체 입력 JSON(Bash 는 전체 명령), TOOL·TOOL_RESULT 의 meta 에 같은 도구 id', async () => {
    const long = `python train.py ${'--flag value '.repeat(40)}`.trim();
    const events: [string, string, string | null, ActivityMeta | undefined][] = [];
    const fake = fakeClaude(
      ok(toolUse('toolu_9', 'Bash', { command: long, timeout: 600_000 }), toolResult('toolu_9', 'epoch 1\nloss 0.1')),
    );
    await runClaude(request({ onActivity: (kind, message, detail, meta) => events.push([kind, message, detail, meta]) }), fake.deps);
    const [tool, done] = events;
    expect(tool![0]).toBe('TOOL');
    expect(tool![1].length).toBeLessThan(long.length); // 한 줄 글은 줄인 그대로(화면 계약)
    expect(JSON.parse(tool![2]!)).toEqual({ toolUseId: 'toolu_9', name: 'Bash', input: { command: long, timeout: 600_000 } });
    expect(tool![3]).toEqual({ toolUseId: 'toolu_9' });
    expect(done).toEqual(['TOOL_RESULT', '↳ epoch 1 | loss 0.1', 'epoch 1\nloss 0.1', { toolUseId: 'toolu_9' }]);
  });

  test('도구 상세가 너무 길면 입력의 긴 글을 앞뒤만 남겨 줄인다(상한 안의 온전한 JSON — 여러 꼴은 tool-detail.test.ts)', async () => {
    const huge = `${'a'.repeat(15_000)}${'z'.repeat(15_000)}`;
    const events: (string | null)[] = [];
    const fake = fakeClaude(
      ok(toolUse('toolu_w', 'Write', { file_path: '/work/research/p1/a.txt', content: huge }), toolResult('toolu_w', 'ok')),
    );
    await runClaude(request({ onActivity: (kind, _m, detail) => kind === 'TOOL' && events.push(detail) }), fake.deps);
    const parsed = JSON.parse(events[0]!) as { truncated: boolean; input: { file_path: string; content: string } };
    expect(events[0]!.length).toBeLessThanOrEqual(18_000);
    expect(parsed.truncated).toBe(true);
    expect(parsed.input.file_path).toBe('/work/research/p1/a.txt');
    expect(parsed.input.content).toBe(`${'a'.repeat(1000)}…(30000자 중 가운데 28000자 줄임)…${'z'.repeat(1000)}`);
  });
});

describe('무응답과 도는 도구', () => {
  test('출력 없는 도구가 도는 동안에도 SDK 의 tool_progress 가 오면 무응답이 아니다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      yield toolUse('t1', 'Bash', { command: "python3 -c 'import time; time.sleep(75)'" });
      // 상한보다 오래 돌되, 알림 사이는 느린 CI 에서도 상한에 닿지 않을 만큼 띄운다
      for (let i = 1; i <= 10; i++) {
        await wait(50);
        yield { type: 'tool_progress', tool_use_id: 't1', tool_name: 'Bash', parent_tool_use_id: null, elapsed_time_seconds: i * 30 };
      }
      yield toolResult('t1', '');
      yield result();
      child.exit(0);
    });
    const r = await runClaude(request({ idleTimeoutMs: 400 }), fake.deps);
    expect(r.text).toBe('끝났습니다.');
    expect(r.toolCalls).toBe(1);
  });

  test('도구가 도는 동안 아무 메시지도 없으면 무응답 상한에 걸린다(도구를 기다린다고 시계를 멈추지 않는다)', async () => {
    const fake = fakeClaude(async function* (call) {
      call.spawn();
      yield init();
      yield toolUse('t1', 'Bash', { command: 'make' });
      await call.untilAborted();
    });
    const error = await runClaude(request({ idleTimeoutMs: 30 }), fake.deps).catch((x: unknown) => x);
    expect(error).toMatchObject({ idle: true, toolCalls: 1 });
  });
});
