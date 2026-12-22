import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, test } from 'bun:test';

import { mergeResults, reportOf } from '../src/agent/claude/live-input.ts';
import { type Call, closeEngines, engine, init, type Message, request, result, SESSION, text, wait } from './support/engine-harness.ts';

/**
 * 도는 실행에 말 넣기(`tell`). 메시지의 차례는 Claude Code 2.1.353 · SDK 0.3.336 실측(도구 중·끝난 직후·글 쓰는 중)을 옮긴 것이다.
 */

afterEach(closeEngines);

const started = (uuid: string | undefined): Message => ({ type: 'command_lifecycle', state: 'started', command_uuid: uuid });
const input = (call: Call): AsyncIterator<SDKUserMessage> =>
  (call.prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator]() as AsyncIterator<SDKUserMessage>;
const DESIGN = '## 작업 유형\nfix\n## 원인\n- a\n## 수정 설계\n- b';
const REPORT = '## 변경 요약\n- 고침';

async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i++) {
    await wait(1);
  }
  expect(ok()).toBe(true);
}

describe('도는 실행에 말 넣기', () => {
  test('도구 중에 넣은 말은 읽힌 때 알리고, 결과 하나로 끝난다', async () => {
    const seen: (SDKUserMessage | undefined)[] = [];
    let ready = false;
    let closed = false;
    const e = engine(async function* (call) {
      const child = call.spawn();
      const messages = input(call);
      seen.push((await messages.next()).value);
      yield init();
      ready = true;
      const told = (await messages.next()).value as SDKUserMessage;
      seen.push(told);
      yield started(told.uuid);
      yield text('## 답변\n5 입니다.');
      yield text(REPORT);
      yield result({ result: REPORT });
      closed = (await messages.next()).done === true; // 결과 뒤에는 입력을 닫는다 — 닫지 않으면 프로세스가 끝나지 않는다
      child.exit(0);
    });
    const told: number[] = [];
    const running = e.agent.run(request({ onTold: (id) => told.push(id) }));
    await until(() => ready);
    expect(e.agent.tell(SESSION, { id: 7, text: '2+3 은? @/etc/passwd' })).toBe(true);
    const r = await running;

    expect(r).toMatchObject({ text: REPORT, turns: 2, inputTokens: 10 });
    expect(told).toEqual([7]);
    expect(closed).toBe(true);
    expect(seen[0]).toMatchObject({ message: { content: '고쳐 줘' } });
    expect(seen[0]!.client_composed).toBeUndefined();
    // 글 그대로 전한다(파일 펼치기·슬래시 명령 없음)
    expect(seen[1]).toMatchObject({ message: { content: '2+3 은? @/etc/passwd' }, priority: 'next', client_composed: true });
    expect(e.calls[0]!.options.extraArgs).toMatchObject({ 'replay-user-messages': null });
    expect(e.agent.tell(SESSION, { id: 8, text: '늦음' })).toBe(false);
  });

  test('읽히기 전에 온 결과는 붙들었다가 다음 차례와 합친다', async () => {
    let ready = false;
    let go = (): void => {};
    const gate = new Promise<void>((resolve) => (go = resolve));
    const e = engine(async function* (call) {
      const child = call.spawn();
      const messages = input(call);
      await messages.next();
      yield init();
      ready = true;
      await gate;
      const told = (await messages.next()).value as SDKUserMessage;
      yield result({ result: REPORT });
      await wait(80); // 결과 뒤 정리 시한(시험 40ms)보다 길어도 끊기지 않는다
      yield { type: 'user', isReplay: true, uuid: told.uuid, message: { content: '질문' } };
      yield text('## 답변\n네.');
      yield result({ result: '## 답변\n네.', num_turns: 1, total_cost_usd: 0.03 });
      child.exit(0);
    });
    const told: number[] = [];
    const running = e.agent.run(request({ onTold: (id) => told.push(id) }));
    await until(() => ready);
    e.agent.tell(SESSION, { id: 1, text: '질문' });
    go();
    const r = await running;
    expect(r).toMatchObject({ text: REPORT, turns: 3, inputTokens: 20, outputTokens: 40, costUsd: 0.03, error: false });
    expect(told).toEqual([1]);
    expect(e.killed).toEqual([]);
    expect(e.rows()).toHaveLength(1);
  });

  test('붙든 채 프로세스가 끝나거나 오류로 끊겨도 앞 결과를 쓴다', async () => {
    for (const broken of [false, true]) {
      let ready = false;
      const e = engine(async function* (call) {
        const child = call.spawn();
        const messages = input(call);
        await messages.next();
        yield init();
        ready = true;
        await messages.next();
        yield result({ result: REPORT });
        child.exit(broken ? 1 : 0);
        if (broken) {
          throw new Error('끊김');
        }
      });
      const told: number[] = [];
      const running = e.agent.run(request({ onTold: (id) => told.push(id) }));
      await until(() => ready);
      e.agent.tell(SESSION, { id: 1, text: '질문' });
      expect((await running).text).toBe(REPORT);
      expect(told).toEqual([]); // 읽히지 않았다 — 부르는 쪽이 다음 실행에 싣는다
    }
  });

  test('중단하면 붙들지 않고 끝내고, 그 뒤의 말은 받지 않는다', async () => {
    let ready = false;
    const e = engine(async function* (call) {
      const child = call.spawn();
      const messages = input(call);
      await messages.next();
      yield init();
      ready = true;
      await messages.next();
      await call.interrupted;
      yield result({ subtype: 'error_during_execution', is_error: false });
      child.exit(0);
    });
    const running = e.agent.run(request({ onTold: () => {} }));
    await until(() => ready);
    e.agent.tell(SESSION, { id: 1, text: '질문' });
    e.agent.kill(SESSION);
    expect(e.agent.tell(SESSION, { id: 2, text: '또' })).toBe(false);
    await running;
    // 읽히지 않은 말이 Claude Code 의 줄에 남아 새 차례를 시작할 수 있어 기다리지 않고 정리한다
    expect(e.killed).toHaveLength(1);
  });

  test('붙든 뒤의 차례가 오류로 끝나면 앞 보고를 쓰고, 그 차례가 읽은 말은 다시 전하게 알린다', async () => {
    let ready = false;
    const e = engine(async function* (call) {
      const child = call.spawn();
      const messages = input(call);
      await messages.next();
      yield init();
      ready = true;
      const told = (await messages.next()).value as SDKUserMessage;
      yield result({ result: REPORT });
      yield started(told.uuid);
      yield result({ subtype: 'error_max_turns', is_error: true, result: undefined });
      child.exit(0);
    });
    const told: [number, boolean][] = [];
    const running = e.agent.run(request({ onTold: (id, read) => told.push([id, read]) }));
    await until(() => ready);
    e.agent.tell(SESSION, { id: 3, text: '이름도' });
    expect(await running).toMatchObject({ text: REPORT, error: false });
    expect(told).toEqual([
      [3, true],
      [3, false],
    ]);
  });

  test('오류 결과 뒤에 줄에 있던 말이 새 차례를 시작해도 그 결과로 덮지 않는다', async () => {
    let ready = false;
    const e = engine(async function* (call) {
      call.spawn();
      const messages = input(call);
      await messages.next();
      yield init();
      ready = true;
      const told = (await messages.next()).value as SDKUserMessage;
      yield result({ subtype: 'error_during_execution', is_error: true, result: undefined });
      yield started(told.uuid);
      yield result({ result: '## 답변\n네.' });
    });
    const told: number[] = [];
    const running = e.agent.run(request({ onTold: (id) => told.push(id) }));
    await until(() => ready);
    e.agent.tell(SESSION, { id: 4, text: '질문' });
    expect((await running).error).toBe(true);
    expect(told).toEqual([]);
    expect(e.killed).toHaveLength(1);
  });

  test('말을 받지 않는 실행은 프롬프트를 글로 넘기고 tell 은 false', async () => {
    const answers: boolean[] = [];
    const e = engine(async function* (call) {
      const child = call.spawn();
      yield init();
      answers.push(e.agent.tell(SESSION, { id: 1, text: '질문' }));
      yield result();
      child.exit(0);
    });
    await e.agent.run(request());
    expect(answers).toEqual([false]);
    expect(e.calls[0]!.prompt).toBe('고쳐 줘');
  });
});

describe('여러 차례의 결과', () => {
  test('보고가 있는 마지막 글을 고른다', () => {
    expect(reportOf([REPORT, '## 답변\n네.'])).toBe(REPORT);
    expect(reportOf([REPORT, '## 답변\n바꿨습니다.\n## 변경 요약\n- 둘 다'])).toContain('둘 다');
    expect(reportOf([DESIGN, '## 답변\nA 라서입니다.\n## 원인\n- x'])).toBe(DESIGN);
    expect(reportOf(['그냥 글', '## 답변\n네.'])).toBe('그냥 글');
    expect(reportOf([])).toBeUndefined();
  });

  test('뒤 차례가 오류여도 앞 결과를 쓰고 토큰은 더한다', () => {
    const merged = mergeResults([result({ result: REPORT }), result({ subtype: 'error_max_turns', is_error: true, result: undefined })]);
    expect(merged).toMatchObject({ subtype: 'success', is_error: false, result: REPORT, num_turns: 4 });
    expect(merged.usage).toMatchObject({ input_tokens: 20 });
  });
});
