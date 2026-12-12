import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, test } from 'bun:test';
import { z } from 'zod';

import { runClaude } from '../src/claude/runner.ts';
import { UsageLimitError } from '../src/claude/types.ts';
import { callSdkTool, callsTools, deniedReason, fakeClaude, fakeRunner } from '../src/testing/fake-claude.ts';
import { SESSION } from '../src/testing/messages.ts';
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
    expect(results.map((r) => r.content)).toEqual([[{ type: 'text', text: '1번째' }], [{ type: 'text', text: '2번째' }], [{ type: 'text', text: '3번째' }]]);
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
      request({ prompt: '메모', mcpServers: { notes: notesServer(notes) }, allowedTools: ['mcp__notes__add'], onActivity: (_k, m) => events.push(m) }),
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
});
