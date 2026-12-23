import { describe, expect, test } from 'bun:test';

import { resumeOrRestart } from '../src/claude/resume.ts';
import { AgentError } from '../src/claude/types.ts';

const missing = () => new AgentError('No conversation found with session ID: s1');

/** 부른 세션을 적고, 차례대로 던지거나 답한다. */
function runner(...outcomes: (Error | string)[]) {
  const sessions: (string | null)[] = [];
  const run = async (session: string | null): Promise<string> => {
    sessions.push(session);
    const next = outcomes.shift();
    if (next instanceof Error) {
      throw next;
    }
    return next ?? '';
  };
  return { sessions, run };
}

describe('세션 이어 쓰기(resumeOrRestart)', () => {
  test('세션이 있으면 이어서 한 번 돈다', async () => {
    const r = runner('답');
    expect(await resumeOrRestart('s1', r.run)).toBe('답');
    expect(r.sessions).toEqual(['s1']);
  });

  test('이어 쓸 세션이 없어졌으면 알리고 새 세션으로 한 번 더 돈다', async () => {
    const r = runner(missing(), '답');
    let restarted = 0;
    expect(await resumeOrRestart('s1', r.run, { onRestart: () => restarted++ })).toBe('답');
    expect(r.sessions).toEqual(['s1', null]);
    expect(restarted).toBe(1);
  });

  test('새 세션도 실패하면 그 오류를 던진다(세 번 돌지 않는다)', async () => {
    const r = runner(missing(), missing(), '답');
    await expect(resumeOrRestart('s1', r.run)).rejects.toThrow('No conversation found');
    expect(r.sessions).toEqual(['s1', null]);
  });

  test('다른 오류, 처음부터 새 세션, 중단은 다시 돌지 않는다', async () => {
    const other = runner(new AgentError('실패'));
    await expect(resumeOrRestart('s1', other.run)).rejects.toThrow('실패');
    const fresh = runner(missing());
    await expect(resumeOrRestart(null, fresh.run)).rejects.toThrow('No conversation found');
    const stopped = runner(missing());
    await expect(resumeOrRestart('s1', stopped.run, { signal: AbortSignal.abort() })).rejects.toThrow('No conversation found');
    expect([other.sessions, fresh.sessions, stopped.sessions]).toEqual([['s1'], [null], ['s1']]);
  });
});
