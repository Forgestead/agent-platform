import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, test } from 'bun:test';
import { z } from 'zod';

import { runClaude } from '../src/claude/runner.ts';
import { UsageLimitError } from '../src/claude/types.ts';
import { callSdkTool, callsTools, deniedReason, fakeClaude, fakeRunner } from '../src/testing/fake-claude.ts';
import { init, result, SESSION } from '../src/testing/messages.ts';
import { request } from './support/runner-request.ts';

/** 제품 시험용 가짜(`src/testing/fake-claude.ts`) 자체의 시험. */
function notesServer(notes: string[], delayMs = 0) {
  return createSdkMcpServer({
    name: 'notes',
    tools: [
      tool('add', '메모를 더한다', { text: z.string().min(1) }, async ({ text }) => {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        notes.push(text);
        return { content: [{ type: 'text', text: `${notes.length}번째` }] };
      }),
    ],
  });
}

describe('앱 안 MCP 서버 부르기', () => {
  test('같은 서버로 여러 번, 동시에 불러도 차례로 돈다', async () => {
    const notes: string[] = [];
    const servers = { notes: notesServer(notes, 5) };
    const results = await Promise.all(['a', 'b', 'c'].map((text) => callSdkTool(servers, 'mcp__notes__add', { text })));
    expect(notes).toEqual(['a', 'b', 'c']);
    expect(results.map((r) => r.content)).toEqual([
      [{ type: 'text', text: '1번째' }],
      [{ type: 'text', text: '2번째' }],
      [{ type: 'text', text: '3번째' }],
    ]);
    // 끝난 뒤에도 다시 부를 수 있다
    expect((await callSdkTool(servers, 'mcp__notes__add', { text: 'd' })).isError).not.toBe(true);
  });

  test('입력 검사에 걸리면 오류 결과, 없는 도구도 오류 결과, 없는 서버는 던진다', async () => {
    const notes: string[] = [];
    const servers = { notes: notesServer(notes) };
    expect((await callSdkTool(servers, 'mcp__notes__add', { text: '' })).isError).toBe(true);
    expect((await callSdkTool(servers, 'mcp__notes__nope', {})).isError).toBe(true);
    expect(notes).toEqual([]);
    await expect(callSdkTool(servers, 'mcp__other__add', {})).rejects.toThrow("'mcp__other__add' 을 처리할 앱 안 MCP 서버가 없습니다");
    await expect(callSdkTool(undefined, 'Read', {})).rejects.toThrow('mcpServers: 없음');
  });

  test('서버 이름에 밑줄이 있어도 찾는다', async () => {
    const notes: string[] = [];
    await callSdkTool({ my_notes: notesServer(notes) }, 'mcp__my_notes__add', { text: 'x' });
    expect(notes).toEqual(['x']);
  });

  test('권한 판단: 금지 먼저, bypass, 허용 목록(이름·서버 전체·와일드카드)', () => {
    const name = 'mcp__notes__add';
    expect(deniedReason(name, { allowedTools: [name] })).toBeNull();
    expect(deniedReason(name, { allowedTools: ['mcp__notes'] })).toBeNull();
    expect(deniedReason(name, { allowedTools: ['mcp__notes__*'] })).toBeNull();
    expect(deniedReason(name, { allowedTools: ['mcp__note'] })).toContain('허용 목록에 없음');
    expect(deniedReason(name, { allowedTools: [] })).toContain('허용 목록에 없음');
    expect(deniedReason(name, { permissionMode: 'bypassPermissions' })).toBeNull();
    expect(deniedReason(name, { allowedTools: [name], disallowedTools: ['mcp__notes'] })).toContain('금지 목록');
  });
});

describe('가짜 SDK', () => {
  test('callsTools 대본: 실행기를 거쳐 처리기가 돌고 결과 글을 돌려준다', async () => {
    const notes: string[] = [];
    const fake = fakeClaude(callsTools([['mcp__notes__add', { text: '읽을 논문' }]], '메모했습니다.'));
    const r = await runClaude(request({ mcpServers: { notes: notesServer(notes) }, allowedTools: ['mcp__notes__add'] }), fake.deps);
    expect(notes).toEqual(['읽을 논문']);
    expect(r).toMatchObject({ text: '메모했습니다.', toolCalls: 1 });
    expect(fake.calls[0]!.tools).toEqual([
      {
        id: 'tool-1',
        name: 'mcp__notes__add',
        input: { text: '읽을 논문' },
        allowed: true,
        isError: false,
        text: '1번째',
        result: { content: [{ type: 'text', text: '1번째' }] },
      },
    ]);
  });
});

describe('가짜 실행기', () => {
  test('요청을 모으고, 응답 함수가 도구를 불러 결과를 채운다', async () => {
    const notes: string[] = [];
    const events: string[] = [];
    const runner = fakeRunner(async (req, tools) => {
      await tools.call('mcp__notes__add', { text: req.prompt });
      const denied = await tools.call('mcp__notes__remove', {});
      expect(denied.allowed).toBe(false);
      return { text: '완료', usage: { input: 5 } };
    });
    const r = await runner.run(
      request({
        prompt: '메모',
        mcpServers: { notes: notesServer(notes) },
        allowedTools: ['mcp__notes__add'],
        onActivity: (_k, m) => events.push(m),
      }),
    );
    expect(notes).toEqual(['메모']);
    expect(r).toEqual({
      sessionId: SESSION,
      text: '완료',
      turns: 1,
      toolCalls: 2,
      durationMs: 0,
      model: null,
      usage: { input: 5, output: 0, cacheRead: 0, cacheCreate: 0, costUsd: null },
    });
    expect(runner.requests).toHaveLength(1);
    expect(events[0]).toBe('mcp__notes__add {"text":"메모"}');
    expect(events.at(-1)).toStartWith('⚠ mcp__notes__remove 오류: Permission to use mcp__notes__remove has been denied');
  });

  test('이어 쓴 세션 id 를 돌려주고, 응답 함수가 던지면 그대로 던진다', async () => {
    expect((await fakeRunner().run(request({ resumeSessionId: 'abc' }))).sessionId).toBe('abc');
    const limited = fakeRunner(() => {
      throw new UsageLimitError('한도', new Date(Date.now() + 60_000), 0);
    });
    await expect(limited.run(request())).rejects.toBeInstanceOf(UsageLimitError);
  });

  test('빈 세션 id·모델(공백 포함)은 실행기처럼 없는 것으로 본다', async () => {
    const r = await fakeRunner().run(request({ resumeSessionId: '  ', model: '' }));
    expect(r).toMatchObject({ sessionId: SESSION, model: null });
    const trimmed = await fakeRunner().run(request({ resumeSessionId: ' abc ', model: ' haiku ' }));
    expect(trimmed).toMatchObject({ sessionId: 'abc', model: 'haiku' });
  });

  test('도구 활동은 실행기와 같은 꼴: TOOL detail 은 도구 id·입력 JSON, meta 에 도구 id', async () => {
    const events: unknown[][] = [];
    const runner = fakeRunner(async (_req, tools) => {
      await tools.call('mcp__notes__add', { text: '메모' });
      return {};
    });
    await runner.run(
      request({ mcpServers: { notes: notesServer([]) }, allowedTools: ['mcp__notes__add'], onActivity: (...args) => events.push(args) }),
    );
    expect(events).toEqual([
      [
        'TOOL',
        'mcp__notes__add {"text":"메모"}',
        '{"toolUseId":"tool-1","name":"mcp__notes__add","input":{"text":"메모"}}',
        { toolUseId: 'tool-1' },
      ],
    ]);
  });

  test('도구 활동과 거부는 실행기(가짜 SDK 를 넣은 runClaude)와 같다: 성공, 입력 오류, 처리기 오류, 허용 밖, 기본 금지', async () => {
    const uses: [string, Record<string, unknown>][] = [
      ['mcp__notes__add', { text: '메모' }],
      ['mcp__notes__add', { text: '' }],
      ['mcp__notes__fail', {}],
      ['mcp__notes__remove', {}],
      // 기본 금지(DEFAULT_DISALLOWED_TOOLS)는 허용 목록에 넣어도 거부된다
      ['PowerShell', { command: 'dir' }],
    ];
    const allowedTools = ['mcp__notes__add', 'mcp__notes__fail', 'PowerShell'];
    const toolEvents = (events: unknown[][]) => events.filter(([kind]) => kind === 'TOOL' || kind === 'TOOL_RESULT');

    const viaRunner: unknown[][] = [];
    const fake = fakeClaude(callsTools(uses));
    await runClaude(
      request({ mcpServers: { notes: failingNotesServer() }, allowedTools, onActivity: (...a) => viaRunner.push(a) }),
      fake.deps,
    );

    const viaFake: unknown[][] = [];
    let outcomes: readonly unknown[] = [];
    const runner = fakeRunner(async (_req, tools) => {
      for (const [name, input] of uses) {
        await tools.call(name, input);
      }
      outcomes = tools.calls;
    });
    await runner.run(request({ mcpServers: { notes: failingNotesServer() }, allowedTools, onActivity: (...a) => viaFake.push(a) }));

    expect(toolEvents(viaFake)).toEqual(toolEvents(viaRunner));
    expect(outcomes).toEqual(fake.calls[0]!.tools);
    // 실행기는 성공한 맞춤 도구의 결과를 알리지 않고(TOOL 만), 오류는 첫 두 줄을 ` | ` 로 이어 알린다
    expect(toolEvents(viaRunner).map(([kind, message]) => `${kind as string} ${(message as string).split(':')[0]}`)).toEqual([
      'TOOL mcp__notes__add {"text"',
      'TOOL mcp__notes__add {"text"',
      'TOOL_RESULT ⚠ mcp__notes__add 오류',
      'TOOL mcp__notes__fail',
      'TOOL_RESULT ⚠ mcp__notes__fail 오류',
      'TOOL mcp__notes__remove',
      'TOOL_RESULT ⚠ mcp__notes__remove 오류',
      'TOOL PowerShell {"command"',
      'TOOL_RESULT ⚠ PowerShell 오류',
    ]);
    expect(viaFake.find(([, message]) => (message as string).startsWith('⚠ mcp__notes__fail'))![1]).toContain('첫 줄 | 둘째 줄');
    expect(viaFake.at(-1)![1]).toContain('fake-claude: 금지 목록');
  });

  test('동시에 불러도 도구 id 가 겹치지 않아 오류가 제 도구 이름으로 나온다', async () => {
    const events: unknown[][] = [];
    const runner = fakeRunner(async (_req, tools) => {
      await Promise.all([tools.call('mcp__notes__fail', {}), tools.call('mcp__notes__add', { text: 'x' })]);
    });
    await runner.run(
      request({
        mcpServers: { notes: failingNotesServer() },
        allowedTools: ['mcp__notes__fail', 'mcp__notes__add'],
        onActivity: (...a) => events.push(a),
      }),
    );
    expect(events.filter(([kind]) => kind === 'TOOL').map(([, , , meta]) => meta)).toEqual([
      { toolUseId: 'tool-1' },
      { toolUseId: 'tool-2' },
    ]);
    const results = events.filter(([kind]) => kind === 'TOOL_RESULT');
    expect(results).toHaveLength(1);
    expect(results[0]![1]).toStartWith('⚠ mcp__notes__fail 오류: 첫 줄 | 둘째 줄');
    expect(results[0]![3]).toEqual({ toolUseId: 'tool-1' });
  });
});

describe('가짜 SDK 의 도구 id', () => {
  test('useTool 을 먼저 여럿 만들고 차례로 돌려도 기본 id 가 겹치지 않는다', async () => {
    const events: unknown[][] = [];
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn();
      yield init();
      const fail = call.useTool('mcp__notes__fail', {});
      const add = call.useTool('mcp__notes__add', { text: 'x' });
      yield* fail;
      yield* add;
      yield result();
      child.exit(0);
    });
    await runClaude(
      request({
        mcpServers: { notes: failingNotesServer() },
        allowedTools: ['mcp__notes__fail', 'mcp__notes__add'],
        onActivity: (...a) => events.push(a),
      }),
      fake.deps,
    );
    expect(fake.calls[0]!.tools.map((t) => t.id)).toEqual(['tool-1', 'tool-2']);
    expect(events.filter(([kind]) => kind === 'TOOL_RESULT').map(([, message]) => (message as string).split(':')[0])).toEqual([
      '⚠ mcp__notes__fail 오류',
    ]);
  });
});

/** 처리기가 여러 줄 오류로 던지는 도구(`fail`)를 더한 메모 서버. */
function failingNotesServer() {
  return createSdkMcpServer({
    name: 'notes',
    tools: [
      tool('add', '메모를 더한다', { text: z.string().min(1) }, async () => ({ content: [{ type: 'text', text: '1번째' }] })),
      tool('fail', '늘 실패한다', {}, async () => {
        throw new Error('첫 줄\n둘째 줄\n셋째 줄');
      }),
    ],
  });
}

describe('가짜 SDK 의 프로세스', () => {
  test('spawn(pid) 는 그 호출에만 적용된다: 숫자는 그 pid, null 은 pid 없음, 없으면 다음 번호', async () => {
    const pids: (number | undefined)[] = [];
    const fake = fakeClaude(async function* (call) {
      const child = call.spawn(call.prompt === 'none' ? null : call.prompt === 'fixed' ? 4242 : undefined);
      pids.push(child.pid);
      yield { type: 'result', subtype: 'success', is_error: false, result: '끝', num_turns: 1, session_id: SESSION, usage: {} };
      child.exit(0);
    });
    for (const prompt of ['fixed', 'none', 'next', 'next']) {
      await runClaude(request({ prompt }), fake.deps);
    }
    expect(pids[0]).toBe(4242);
    expect(pids[1]).toBeUndefined();
    expect(pids[2]).toBeNumber();
    expect(pids[3]).toBe(pids[2]! + 1);
  });

  test('같은 앱 안 MCP 서버 인스턴스를 두 실행에 차례로 넘겨도 돈다(실제 SDK 실측과 같다)', async () => {
    const notes: string[] = [];
    const shared = { notes: notesServer(notes) };
    for (const text of ['FIRST', 'SECOND']) {
      const fake = fakeClaude(callsTools([['mcp__notes__add', { text }]], '완료'));
      await runClaude(request({ mcpServers: shared, allowedTools: ['mcp__notes__add'] }), fake.deps);
    }
    expect(notes).toEqual(['FIRST', 'SECOND']);
  });
});
