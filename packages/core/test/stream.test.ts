import { describe, expect, test } from 'bun:test';

import { parseResult, type RateLimitInfo, RunStream, withModelUsage } from '../src/claude/stream.ts';
import type { ActivityKind } from '../src/claude/types.ts';
import {
  errorResult,
  init,
  inSubagent,
  type Message,
  rate,
  RESETS_AT,
  result,
  text,
  toolResult,
  toolUse,
} from '../src/testing/messages.ts';

/**
 * 스트림 해석(`claude/stream.ts`). dev `test/agent-engine.test.ts` 의 「활동 이벤트」·「사용량 한도」 확인을 엔진 없이
 * `RunStream` 에 메시지를 바로 넣어 본다(엔진을 거친 확인은 `runner.test.ts`).
 */
function stream(messages: Message[], options: { cwd?: string; now?: () => number } = {}) {
  const events: [ActivityKind, string, string | null][] = [];
  const limits: RateLimitInfo[] = [];
  const s = new RunStream(
    options.cwd ?? '/work/repos/shop',
    (kind, message, detail) => events.push([kind, message, detail]),
    options.now ?? Date.now,
    (info) => limits.push(info),
  );
  for (const m of messages) {
    s.handle(m);
  }
  return { s, events, limits };
}

describe('활동 이벤트', () => {
  test('도구 호출·글·결과를 화면 글로 바꾸고 도구 호출을 센다', () => {
    const { s, events } = stream([
      init(),
      text('  파일을 봅니다.\n둘째 줄  '),
      toolUse('t1', 'Read', { file_path: '/work/repos/shop/src/A.java' }),
      toolResult('t1', '파일 내용'),
      toolUse('t2', 'Bash', { command: 'gradlew test' }),
      toolResult('t2', [{ type: 'text', text: 'BUILD SUCCESSFUL\n2 tests\n3\n4' }]),
      toolUse('t3', 'Bash', { command: 'true' }),
      toolResult('t3', ''),
      toolUse('t4', 'Edit', { file_path: 'src/B.java' }),
      toolResult('t4', '첫 줄\n둘째 줄\n셋째 줄', true),
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'thinking', thinking: '생각' },
            { type: 'text', text: '   ' },
          ],
        },
      },
      { type: 'system', subtype: 'thinking_tokens' },
    ]);
    expect(s.toolCalls).toBe(4);
    expect(s.cliVersion).toBe('2.1.336');
    expect(events).toEqual([
      ['TEXT', '파일을 봅니다. 둘째 줄', '파일을 봅니다.\n둘째 줄'],
      ['TOOL', 'Read src/A.java', null],
      // 오류가 아닌 Read 결과는 이벤트를 내지 않는다
      ['TOOL', 'Bash gradlew test', null],
      ['TOOL_RESULT', '↳ BUILD SUCCESSFUL | 2 tests | 3', 'BUILD SUCCESSFUL\n2 tests\n3\n4\n'],
      ['TOOL', 'Bash true', null],
      ['TOOL_RESULT', '↳ (출력 없음)', ''],
      ['TOOL', 'Edit src/B.java', null],
      ['TOOL_RESULT', '⚠ Edit 오류: 첫 줄 | 둘째 줄', '첫 줄\n둘째 줄\n셋째 줄'],
    ]);
  });

  test('맞춤 도구(MCP)는 이름과 입력 JSON 으로 적는다', () => {
    const { events } = stream([toolUse('m1', 'mcp__research__save_paper_analysis', { paperId: 'p1', score: 3 })]);
    expect(events).toEqual([['TOOL', 'mcp__research__save_paper_analysis {"paperId":"p1","score":3}', null]]);
  });

  test('서브 에이전트의 시작과 완료 글(화면이 짝짓는다)', () => {
    let now = 1_000_000;
    const { s, events } = stream([], { now: () => now });
    s.handle(toolUse('a1', 'Agent', { description: '테스트 찾기', prompt: '…' }));
    now += 12_400;
    s.handle(toolResult('a1', '찾음'));
    s.handle(toolUse('a2', 'Task', { description: '빌드' }));
    now += 3_000;
    s.handle(toolResult('a2', '실패', true));
    expect(events.map((e) => e[1])).toEqual([
      'Agent 테스트 찾기',
      '↳ Agent 완료 (테스트 찾기) · 12s',
      'Task 빌드',
      '⚠ Task 완료 (빌드) · 3s · 오류',
    ]);
  });

  test('받는 쪽이 예외를 던져도 처리를 계속한다', () => {
    const s = new RunStream(
      '/w',
      () => {
        throw new Error('화면이 닫혔다');
      },
      Date.now,
      () => {},
    );
    s.handle(text('하나'));
    s.handle(toolUse('t1', 'Bash', { command: 'ls' }));
    s.handle(result());
    expect(s.toolCalls).toBe(1);
    expect(s.result).not.toBeNull();
  });

  test('모르는 모양의 메시지는 건너뛰고, 메시지마다 무응답 시계를 되돌린다', () => {
    let now = 10;
    const { s } = stream([], { now: () => now });
    now = 50;
    for (const m of [
      { type: 'assistant' },
      { type: 'user', message: { content: 'plain' } },
      { nothing: true },
      { type: 'assistant', message: { content: [null, 3] } },
    ]) {
      s.handle(m);
    }
    expect(s.lastActivityAt).toBe(50);
    expect(s.toolCalls).toBe(0);
    expect(s.lastMessage).toBe('{"type":"assistant","message":{"content":[null,3]}}');
  });

  test('도구가 도는 동안 오는 tool_progress 도 무응답 시계를 되돌린다(글은 내지 않는다)', () => {
    let now = 10;
    const { s, events } = stream([toolUse('t1', 'Bash', { command: 'make' })], { now: () => now });
    now = 30_010;
    s.handle({ type: 'tool_progress', tool_use_id: 't1', tool_name: 'Bash', parent_tool_use_id: null, elapsed_time_seconds: 30 });
    expect(s.lastActivityAt).toBe(30_010);
    expect(events.map((e) => e[0])).toEqual(['TOOL']);
  });
});

describe('도구 상세(toolDetail)', () => {
  const messages = [
    toolUse('t1', 'Bash', { command: 'ls -la' }),
    toolResult('t1', 'a'),
    toolUse('t2', 'Read', { file_path: '/w/x.md' }),
    toolResult('t2', '본문', true),
  ];

  test('기본은 끔: TOOL 의 detail 은 null, 받는 쪽을 인자 셋으로 부른다(dev 와 같은 동작)', () => {
    const calls: unknown[][] = [];
    const s = new RunStream(
      '/w',
      (...args: unknown[]) => calls.push(args),
      Date.now,
      () => {},
    );
    messages.forEach((m) => s.handle(m));
    expect(calls).toEqual([
      ['TOOL', 'Bash ls -la', null],
      ['TOOL_RESULT', '↳ a', 'a'],
      ['TOOL', 'Read x.md', null],
      ['TOOL_RESULT', '⚠ Read 오류: 본문', '본문'],
    ]);
  });

  test('켜면 TOOL detail 에 도구 id·이름·전체 입력 JSON, TOOL·TOOL_RESULT 에 짝지을 도구 id', () => {
    const calls: unknown[][] = [];
    const s = new RunStream(
      '/w',
      (...args: unknown[]) => calls.push(args),
      Date.now,
      () => {},
      { toolDetail: true },
    );
    messages.forEach((m) => s.handle(m));
    expect(calls).toEqual([
      ['TOOL', 'Bash ls -la', '{"toolUseId":"t1","name":"Bash","input":{"command":"ls -la"}}', { toolUseId: 't1' }],
      ['TOOL_RESULT', '↳ a', 'a', { toolUseId: 't1' }],
      ['TOOL', 'Read x.md', '{"toolUseId":"t2","name":"Read","input":{"file_path":"/w/x.md"}}', { toolUseId: 't2' }],
      ['TOOL_RESULT', '⚠ Read 오류: 본문', '본문', { toolUseId: 't2' }],
    ]);
  });
});

describe('한도 판별', () => {
  test('한도 이벤트의 거부: 초기화 시각(초)을 밀리초로 읽고, 받은 정보를 넘긴다', () => {
    const { s, limits } = stream([rate('rejected', RESETS_AT)]);
    expect(s.sawLimit).toBe(true);
    expect(s.sawLimitSignal).toBe(true);
    expect(s.limitUntil).toEqual(new Date(RESETS_AT * 1000));
    expect(limits).toHaveLength(1);
    expect(limits[0]).toMatchObject({ status: 'rejected', resetsAt: RESETS_AT });
  });

  test('추가 사용량으로 계속 쓰는 중의 거부는 한도가 아니다', () => {
    expect(stream([rate('rejected', RESETS_AT, { isUsingOverage: true })]).s.sawLimit).toBe(false);
    expect(stream([rate('rejected', RESETS_AT, { overageInUse: true })]).s.sawLimit).toBe(false);
  });

  test('거부 뒤에 허용 이벤트가 오면 풀린다', () => {
    const { s } = stream([rate('rejected', RESETS_AT), rate('allowed', RESETS_AT)]);
    expect(s.sawLimit).toBe(false);
    expect(s.limitUntil).toBeNull();
  });

  test('어시스턴트 오류 rate_limit 과 그 글', () => {
    const { s } = stream([text("You've hit your session limit · resets 2:20pm (Asia/Seoul)", 'rate_limit')]);
    expect(s.sawLimitSignal).toBe(true);
    expect(s.limitText).toBe("You've hit your session limit · resets 2:20pm (Asia/Seoul)");
  });

  test('마지막 글이 한도 문구면 한도다(구조화 신호는 아님). 그 뒤 실행이 이어지면 풀린다', () => {
    const limited = stream([text("You've hit your usage limit")]).s;
    expect(limited.sawLimit).toBe(true);
    expect(limited.sawLimitSignal).toBe(false);
    expect(limited.limitText).toBe("You've hit your usage limit");
    const continued = stream([text("You've hit your usage limit"), toolUse('t1', 'Read', { file_path: 'a' })]).s;
    expect(continued.sawLimit).toBe(false);
  });

  test('글에 rate limit 이라는 말이 있는 것만으로는 한도가 아니다', () => {
    expect(stream([text('RateLimiter 가 rate limited 응답(429)을 냅니다.')]).s.sawLimit).toBe(false);
  });

  test('서브 에이전트 안의 글에 든 한도 문구와 모델 오류는 보지 않는다', () => {
    const { s } = stream([inSubagent(text("You've hit your usage limit")), inSubagent(text('x', 'model_not_found'))]);
    expect(s.sawLimit).toBe(false);
    expect(s.modelMissing).toBe(false);
  });

  test('본 실행의 모델 오류', () => {
    expect(stream([text('There is an issue with the selected model', 'model_not_found')]).s.modelMissing).toBe(true);
  });
});

describe('결과', () => {
  test('성공한 result 를 옮긴다', () => {
    expect(parseResult(result(), 3, 1234)).toEqual({
      text: '끝났습니다.',
      sessionId: '11111111-2222-4333-8444-555555555555',
      error: false,
      costUsd: 0.01,
      turns: 2,
      toolCalls: 3,
      elapsedMs: 1234,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 30,
      cacheCreateTokens: 40,
    });
  });

  test('오류로 끝난 result 는 errors 배열을 글로 싣는다', () => {
    const r = parseResult(errorResult('error_max_turns', ['Reached maximum number of turns (80)'], { num_turns: 80 }), 0, 0);
    expect(r).toMatchObject({ error: true, turns: 80, text: '(오류) error_max_turns Reached maximum number of turns (80)' });
  });

  test('모델별 사용량이 있으면 그 합으로 토큰을 바꾼다', () => {
    const r = result({
      modelUsage: {
        a: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 },
        b: { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40 },
      },
    });
    expect(withModelUsage(parseResult(r, 0, 0), r)).toMatchObject({
      inputTokens: 11,
      outputTokens: 22,
      cacheReadTokens: 33,
      cacheCreateTokens: 44,
    });
    expect(withModelUsage(parseResult(result(), 0, 0), result())).toMatchObject({ inputTokens: 10 });
  });
});
