import { describe, expect, test } from 'bun:test';

import { ClaudeRunError, FALLBACK_MODEL, isModelUnavailable, runClaude, UNKNOWN_RESET_MS } from '../src/claude/runner.ts';
import { AgentError, AgentTimeoutError, UsageLimitError } from '../src/claude/types.ts';
import { ABORTED, fakeClaude, FAST_TIMING, ok, type Script } from '../src/testing/fake-claude.ts';
import {
  errorResult,
  init,
  inSubagent,
  rate,
  RESETS_AT,
  result,
  SESSION,
  text,
  toolResult,
  toolUse,
  wait,
} from '../src/testing/messages.ts';
import { request } from './support/runner-request.ts';

/** 실행기의 한도·상한·중단·모델 대체(dev `test/agent-engine.test.ts` 의 같은 묶음을 실행기에 맞춘 것). */

describe('사용량 한도', () => {
  test('한도 안내 글과 빈 결과: 초기화 시각을 글에서 읽어 한도 오류로 던진다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield text("You've hit your session limit · resets 2:20pm (Asia/Seoul)");
      yield result({ result: '', num_turns: 0, usage: { input_tokens: 0, output_tokens: 0 } });
      child.exit(0);
    });
    const error = (await runClaude(request(), fake.deps).catch((x: unknown) => x)) as UsageLimitError;
    expect(error).toBeInstanceOf(UsageLimitError);
    expect(error.message).toContain("도구 호출 0회 후): You've hit your session limit · resets 2:20pm (Asia/Seoul)");
    // 서울 14:20 = UTC 05:20
    expect(error.until.toISOString()).toEndWith('T05:20:00.000Z');
    expect(error.until.getTime()).toBeGreaterThan(Date.now());
  });

  test('한도 오류에 그 실행의 결과(세션·토큰)를 싣는다 — 작업 줄이 기록한다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      yield toolUse('t1', 'Read', { file_path: '/work/research/p1/a.md' });
      yield text("You've hit your session limit · resets 2:20pm (Asia/Seoul)");
      yield result({ result: '', num_turns: 1, total_cost_usd: 0.25, usage: { input_tokens: 40, output_tokens: 3 } });
      child.exit(0);
    });
    const error = (await runClaude(request({ model: 'haiku' }), fake.deps).catch((x: unknown) => x)) as UsageLimitError;
    expect(error).toBeInstanceOf(UsageLimitError);
    expect(error.toolCalls).toBe(1);
    expect(error.run).toMatchObject({ sessionId: SESSION, toolCalls: 1, model: 'haiku', usage: { input: 40, output: 3, costUsd: 0.25 } });
    // 직접 만든 한도 오류(실행 결과가 없는 곳)는 null
    expect(new UsageLimitError('한도', new Date(), 0).run).toBeNull();
  });

  test('한도 이벤트의 거부: 이벤트가 알려 준 초기화 시각을 쓰고, 받은 정보를 넘긴다', async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    const infos: unknown[] = [];
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield rate('rejected', resetsAt);
      yield text('한도에 도달했습니다.', 'rate_limit');
      yield result({ is_error: true, result: '한도에 도달했습니다.', num_turns: 1 });
      child.exit(1);
      throw new Error('Claude Code returned an error result');
    });
    const error = (await runClaude(request({ onRateLimit: (info) => infos.push(info) }), fake.deps).catch(
      (x: unknown) => x,
    )) as UsageLimitError;
    expect(error).toBeInstanceOf(UsageLimitError);
    expect(error.until.getTime()).toBe(resetsAt * 1000);
    expect(error.message).toContain('한도에 도달했습니다.');
    expect(infos).toEqual([{ status: 'rejected', resetsAt, rateLimitType: 'five_hour' }]);
  });

  test('어시스턴트 오류 rate_limit 만으로도 한도다. 초기화 시각을 알 수 없으면 30분 뒤', async () => {
    const now = Date.UTC(2026, 11, 12, 3, 0);
    const fake = fakeClaude(
      async function* (call) {
        const child = call.spawn();
        yield text('막혔습니다', 'rate_limit');
        yield result({ result: '', num_turns: 0 });
        child.exit(0);
      },
      { now: () => now },
    );
    const error = (await runClaude(request(), fake.deps).catch((x: unknown) => x)) as UsageLimitError;
    expect(error).toBeInstanceOf(UsageLimitError);
    expect(UNKNOWN_RESET_MS).toBe(30 * 60_000);
    expect(error.until.getTime()).toBe(now + 30 * 60_000);
  });

  test('이미 지난 초기화 시각도 30분 뒤로 본다', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield rate('rejected', 1_000_000_000);
      yield result({ result: '', num_turns: 0 });
      child.exit(0);
    });
    const before = Date.now();
    const error = (await runClaude(request(), fake.deps).catch((x: unknown) => x)) as UsageLimitError;
    expect(error.until.getTime() - before).toBeGreaterThanOrEqual(30 * 60_000 - 5);
    expect(error.until.getTime() - before).toBeLessThan(31 * 60_000);
  });

  test('한도 신호가 있어도 정상으로 끝났으면 결과를 돌려준다', async () => {
    const fake = fakeClaude(ok(rate('rejected', RESETS_AT)));
    expect((await runClaude(request(), fake.deps)).text).toBe('끝났습니다.');
  });

  test('한도가 아닌 것: 글의 rate limit 이라는 말, 추가 사용량 중의 거부, 풀린 거부, 이어진 실행, 서브 에이전트의 글', async () => {
    const endings: Script[] = [
      async function* (call) {
        const child = call.spawn();
        yield text('이 저장소의 rate limit 미들웨어가 rate limited 응답을 냅니다.');
        yield errorResult('error_max_turns', ['max turns']);
        child.exit(1);
      },
      async function* (call) {
        const child = call.spawn();
        yield rate('rejected', RESETS_AT, { isUsingOverage: true });
        yield errorResult('error_max_turns', ['max turns']);
        child.exit(1);
      },
      async function* (call) {
        const child = call.spawn();
        yield rate('rejected', RESETS_AT);
        yield rate('allowed', RESETS_AT);
        yield errorResult('error_max_turns', ['max turns']);
        child.exit(1);
      },
      async function* (call) {
        const child = call.spawn();
        yield text('이 API 는 쿼터를 넘으면 "You have reached your request limit" 오류를 던집니다.');
        yield toolUse('t1', 'Read', { file_path: 'Quota.java' });
        yield toolResult('t1', 'class Quota {}');
        yield errorResult('error_max_turns', ['max turns']);
        child.exit(1);
      },
      async function* (call) {
        const child = call.spawn();
        yield inSubagent(text('usage limit reached'), 't9');
        yield errorResult('error_max_turns', ['max turns']);
        child.exit(1);
      },
    ];
    for (const [i, script] of endings.entries()) {
      const error = await runClaude(request(), fakeClaude(script).deps).catch((x: unknown) => x);
      expect(error, String(i)).toBeInstanceOf(ClaudeRunError);
      expect(error, String(i)).not.toBeInstanceOf(UsageLimitError);
    }
  });
});

describe('실행 시간·무응답 상한', () => {
  const hang: Script = async function* (call) {
    call.spawn();
    yield init();
    yield toolUse('t1', 'Bash', { command: 'sleep 9999' });
    await call.untilAborted();
  };

  test('실행 시간 상한을 넘기면 프로세스 트리를 죽이고 알린다', async () => {
    const fake = fakeClaude(hang);
    const error = await runClaude(request({ timeoutMs: 30 }), fake.deps).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(AgentTimeoutError);
    expect(error).toMatchObject({ idle: false, limitMs: 30, toolCalls: 1, aborted: false });
    expect((error as Error).message).toBe('claude(agent) 타임아웃 (0분 상한, 도구 호출 1회 후)');
    expect(fake.killed).toEqual([fake.children[0]!.pid!]);
  });

  test('출력이 없는 채로 무응답 상한을 넘기면 그때 잰 시간으로 알린다', async () => {
    const fake = fakeClaude(hang);
    const error = await runClaude(request({ idleTimeoutMs: 30 }), fake.deps).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(AgentTimeoutError);
    expect(error).toMatchObject({ idle: true, toolCalls: 1 });
    expect((error as AgentTimeoutError).limitMs).toBeGreaterThanOrEqual(30);
    expect((error as AgentTimeoutError).limitMs).toBeLessThan(1000);
    expect(fake.killed).toEqual([fake.children[0]!.pid!]);
  });

  test('메시지가 계속 오면 무응답이 아니다', async () => {
    // 다 합치면 상한을 넘고, 메시지 사이는 상한보다 훨씬 짧다. 느린 CI 러너가 잠깐 멈춰도 무응답으로 세지 않을 만큼 벌려 둔다.
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      for (let i = 0; i < 10; i++) {
        await wait(40);
        yield { type: 'system', subtype: 'thinking_tokens' };
      }
      yield result();
      child.exit(0);
    });
    expect((await runClaude(request({ idleTimeoutMs: 300 }), fake.deps)).text).toBe('끝났습니다.');
  });

  test('상한 0 은 끔(전체·무응답)', async () => {
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      await wait(40);
      yield result();
      child.exit(0);
    });
    expect((await runClaude(request({ timeoutMs: 0, idleTimeoutMs: 0 }), fake.deps)).text).toBe('끝났습니다.');
  });

  test('결과를 받은 뒤에는 상한을 세지 않는다: 늦게 끝나는 프로세스 때문에 끝난 작업을 버리지 않는다', async () => {
    const fake = fakeClaude(
      async function* (call) {
        const child = call.spawn();
        yield init();
        yield result();
        await wait(60);
        child.exit(0);
      },
      { timing: { ...FAST_TIMING, resultGraceMs: 5_000 } },
    );
    const r = await runClaude(request({ timeoutMs: 15, idleTimeoutMs: 15 }), fake.deps);
    expect(r.text).toBe('끝났습니다.');
    expect(fake.killed).toEqual([]);
  });

  test('결과를 받았는데 프로세스가 끝나지 않으면 정리하고 결과를 돌려준다', async () => {
    const fake = fakeClaude(async function* (call) {
      call.spawn();
      yield init();
      yield result();
      await call.untilAborted();
    });
    expect((await runClaude(request(), fake.deps)).text).toBe('끝났습니다.');
    expect(fake.killed).toEqual([fake.children[0]!.pid!]);
  });

  test('죽여도 스트림이 끝나지 않으면 기다리지 않고 끝낸다', async () => {
    const fake = fakeClaude(async function* (call) {
      call.spawn();
      yield init();
      await new Promise(() => undefined);
    });
    expect(await runClaude(request({ timeoutMs: 20 }), fake.deps).catch((x: unknown) => x)).toBeInstanceOf(AgentTimeoutError);
  });
});

describe('중단', () => {
  test('먼저 부드럽게 멈춘다: 그때까지의 토큰이 든 중단 오류', async () => {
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
    const running = runClaude(request({ signal: controller.signal }), fake.deps);
    await wait(15);
    controller.abort();
    const error = (await running.catch((x: unknown) => x)) as ClaudeRunError;
    expect(error).toBeInstanceOf(ClaudeRunError);
    expect(error.aborted).toBe(true);
    expect(error.message).toBe('claude(agent) 중단됨 (도구 호출 1회 후)');
    expect(error.run).toMatchObject({ turns: 3, toolCalls: 1, usage: { input: 10 } });
    expect(fake.killed).toEqual([]);
  });

  test('제때 멈추지 않으면 프로세스 트리를 죽인다', async () => {
    const controller = new AbortController();
    const fake = fakeClaude(async function* (call) {
      call.spawn();
      yield init();
      await call.untilAborted();
    });
    const running = runClaude(request({ signal: controller.signal }), fake.deps);
    await wait(15);
    controller.abort();
    const error = (await running.catch((x: unknown) => x)) as AgentError;
    expect(error).toBeInstanceOf(AgentError);
    expect(error).not.toBeInstanceOf(AgentTimeoutError);
    expect(error.aborted).toBe(true);
    expect(error.message).toStartWith(`claude(agent) 실패 (exit=SIGKILL): ${ABORTED}`);
    expect(fake.killed).toEqual([fake.children[0]!.pid!]);
  });

  test('프로세스가 뜨기 전에 끊어도 멈춘다', async () => {
    const controller = new AbortController();
    const fake = fakeClaude(async function* (call) {
      await call.untilAborted();
      yield init();
    });
    const running = runClaude(request({ signal: controller.signal }), fake.deps);
    controller.abort();
    const error = (await running.catch((x: unknown) => x)) as AgentError;
    expect(error.aborted).toBe(true);
    expect(error.message).toBe(`claude(agent) 실행 실패: ${ABORTED}`);
  });

  test('시작 전에 이미 중단됐으면 띄우지 않는다', async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = fakeClaude(ok());
    const error = (await runClaude(request({ signal: controller.signal }), fake.deps).catch((x: unknown) => x)) as AgentError;
    expect(error).toBeInstanceOf(AgentError);
    expect(error.aborted).toBe(true);
    expect(error.message).toBe('claude(agent) 실패 (exit=중단): 시작하기 전에 중단을 요청받았습니다.');
    expect(fake.calls).toHaveLength(0);
  });

  test('결과를 받은 뒤의 중단은 결과를 버리지 않는다', async () => {
    const controller = new AbortController();
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield result();
      controller.abort();
      await wait(10);
      child.exit(0);
    });
    expect((await runClaude(request({ signal: controller.signal }), fake.deps)).text).toBe('끝났습니다.');
  });
});

describe('모델을 쓸 수 없을 때', () => {
  const MODEL_ERROR = "There's an issue with the selected model (fable). It may not exist or you may not have access to it.";
  const refused: Script = async function* (call) {
    const child = call.spawn();
    yield init();
    yield text(MODEL_ERROR, 'model_not_found');
    yield result({ is_error: true, result: MODEL_ERROR, num_turns: 1, usage: { input_tokens: 0, output_tokens: 0 } });
    child.exit(1);
    throw new Error(`Claude Code returned an error result: ${MODEL_ERROR}`);
  };

  test('같은 세션을 이어 opus 로 한 번 더 실행한다', async () => {
    const events: [string, string, string | null][] = [];
    const fake = fakeClaude([refused, ok()]);
    const r = await runClaude(
      request({
        model: 'fable',
        effort: 'high',
        onActivity: (kind, message, detail) => kind === 'ERROR' && events.push([kind, message, detail]),
      }),
      fake.deps,
    );
    expect(r).toMatchObject({ text: '끝났습니다.', model: 'opus' });
    expect(FALLBACK_MODEL).toBe('opus');
    expect(events).toEqual([['ERROR', "⚠ 모델 'fable' 사용 불가(권한 없음 또는 미지원) → 'opus' 로 대체 실행", MODEL_ERROR]]);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]!.options).toMatchObject({ model: 'fable', sessionId: SESSION });
    expect(fake.calls[1]!.options).toMatchObject({ model: 'opus', resume: SESSION, effort: 'high' });
    expect(fake.calls[1]!.options.sessionId).toBeUndefined();
    expect(fake.calls[1]!.prompt).toBe('논문을 분석하세요');
  });

  test('이어 쓰던 세션이면 그 세션을 이어 대체한다', async () => {
    const fake = fakeClaude([refused, ok()]);
    await runClaude(request({ model: 'fable', resumeSessionId: 'abc' }), fake.deps);
    expect(fake.calls[1]!.options).toMatchObject({ model: 'opus', resume: 'abc' });
  });

  test('opus 가 거부되면 다시 실행하지 않는다', async () => {
    const fake = fakeClaude([refused, ok()]);
    const error = await runClaude(request({ model: 'Opus' }), fake.deps).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(ClaudeRunError);
    expect(fake.calls).toHaveLength(1);
  });

  test('대체 실행 전에 끊으면 다시 띄우지 않는다', async () => {
    const controller = new AbortController();
    const fake = fakeClaude([refused, ok()]);
    const error = (await runClaude(
      request({ model: 'fable', signal: controller.signal, onActivity: (kind) => kind === 'ERROR' && controller.abort() }),
      fake.deps,
    ).catch((x: unknown) => x)) as AgentError;
    expect(error.aborted).toBe(true);
    expect(error.message).toContain('시작하기 전에 중단을 요청받았습니다');
    expect(fake.calls).toHaveLength(1);
  });

  test('서브 에이전트의 모델 오류로는 다시 돌리지 않는다', async () => {
    const fake = fakeClaude([
      async function* (call) {
        const child = call.spawn();
        yield inSubagent(text(MODEL_ERROR, 'model_not_found'), 't1');
        yield text('서브 에이전트 없이 계속합니다.');
        yield errorResult('error_max_turns', ['max turns']);
        child.exit(1);
      },
      ok(),
    ]);
    expect(await runClaude(request({ model: 'sonnet' }), fake.deps).catch((x: unknown) => x)).toBeInstanceOf(ClaudeRunError);
    expect(fake.calls).toHaveLength(1);
  });

  test('모델 오류 글 판별', () => {
    expect(isModelUnavailable(MODEL_ERROR)).toBe(true);
    expect(isModelUnavailable('[claude-code:unrecognized_model] {"model":"x"}')).toBe(true);
    expect(isModelUnavailable('모델을 바꿨습니다')).toBe(false);
  });
});
