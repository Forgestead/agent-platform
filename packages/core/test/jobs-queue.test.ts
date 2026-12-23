import { afterEach, describe, expect, test } from 'bun:test';

import { ClaudeRunError } from '../src/claude/runner.ts';
import { AgentError, UsageLimitError } from '../src/claude/types.ts';
import { type JobEventMessage, JobEvents } from '../src/jobs/events.ts';
import { JobQueue } from '../src/jobs/queue.ts';
import type { Job } from '../src/jobs/schema.ts';
import { JobStore } from '../src/jobs/store.ts';
import { wait } from '../src/testing/messages.ts';
import { type JobsDatabase, openJobsDatabase } from './support/jobs-db.ts';

const opened: { d: JobsDatabase; q: JobQueue }[] = [];
afterEach(async () => {
  for (const { d, q } of opened.splice(0)) {
    await q.close();
    d.close();
  }
});

async function setup() {
  const d = await openJobsDatabase();
  const store = new JobStore(d.db);
  const events = new JobEvents();
  const q = new JobQueue(store, events);
  const got: JobEventMessage[] = [];
  events.subscribe((m) => got.push(m));
  opened.push({ d, q });
  return { d, store, events, q, got };
}

/** 손으로 끝내는 처리기: 불릴 때마다 기록하고, `release` 로 끝낸다. */
function gate() {
  const started: Job[] = [];
  const pending: PromiseWithResolvers<unknown>[] = [];
  return {
    started,
    handler: (job: Job) => {
      started.push(job);
      const p = Promise.withResolvers<unknown>();
      pending.push(p);
      return p.promise;
    },
    release: (i: number, value: unknown = { ok: i }) => pending[i]!.resolve(value),
    fail: (i: number, error: unknown) => pending[i]!.reject(error),
  };
}

describe('차례와 동시 실행', () => {
  test('한 번에 하나씩, 넣은 차례대로', async () => {
    const { q, store } = await setup();
    const g = gate();
    q.handle('A', g.handler);
    q.start();
    const ids = ['하나', '둘', '셋'].map((title) => q.submit('A', 'p1', title, { title }).id);
    await wait(5);
    expect(g.started.map((j) => j.title)).toEqual(['하나']);
    expect(q.status()).toEqual({ running: ids[0]!, queued: 2, pausedUntil: null, pauseReason: null });
    expect(store.find(ids[1]!)?.status).toBe('QUEUED');
    g.release(0);
    await wait(5);
    expect(g.started.map((j) => j.title)).toEqual(['하나', '둘']);
    g.release(1);
    await wait(5);
    g.release(2);
    await q.idle();
    expect(store.list().map((j) => [j.title, j.status, j.result])).toEqual([
      ['셋', 'DONE', { ok: 2 }],
      ['둘', 'DONE', { ok: 1 }],
      ['하나', 'DONE', { ok: 0 }],
    ]);
    expect(q.status().running).toBeNull();
  });

  test('시작하기 전에는 받아 두기만 한다', async () => {
    const { q, store } = await setup();
    const g = gate();
    q.handle('A', g.handler);
    const j = q.submit('A', 'p1', 't', null);
    await wait(5);
    expect(g.started).toEqual([]);
    expect(store.find(j.id)?.status).toBe('QUEUED');
    q.start();
    await wait(5);
    expect(g.started).toHaveLength(1);
    g.release(0);
    await q.idle();
  });

  test('처리기가 실패하면 FAILED로 닫고 다음 작업을 돌린다. 처리기가 없는 종류도 FAILED', async () => {
    const { q, store } = await setup();
    q.handle('A', async () => {
      throw new Error('PDF를 불러오지 못했습니다');
    });
    q.handle('B', async () => '좋음');
    q.start();
    const a = q.submit('A', 'p1', 'a', null);
    const x = q.submit('X', 'p1', 'x', null);
    const b = q.submit('B', 'p1', 'b', null);
    await q.idle();
    expect(store.find(a.id)).toMatchObject({ status: 'FAILED', error: 'PDF를 불러오지 못했습니다' });
    expect(store.find(x.id)).toMatchObject({ status: 'FAILED', error: '처리기가 없는 작업 종류입니다: X' });
    expect(store.find(b.id)).toMatchObject({ status: 'DONE', result: '좋음' });
    expect(store.events(a.id).map((e) => [e.kind, e.message])).toEqual([
      ['INFO', '▶ 시작'],
      ['ERROR', '✖ 실패: PDF를 불러오지 못했습니다'],
    ]);
    expect(store.events(b.id).map((e) => e.message)).toEqual(['▶ 시작', '■ 완료']);
  });
});

describe('중단', () => {
  test('대기 중인 작업은 바로 ABORTED(처리기를 부르지 않는다)', async () => {
    const { q, store } = await setup();
    const g = gate();
    q.handle('A', g.handler);
    q.start();
    q.submit('A', 'p1', '도는 것', null);
    const waiting = q.submit('A', 'p1', '대기 중인 것', null);
    await wait(5);
    expect(q.abort(waiting.id)).toBe(true);
    expect(store.find(waiting.id)).toMatchObject({ status: 'ABORTED', error: '중단됨' });
    g.release(0);
    await q.idle();
    expect(g.started.map((j) => j.title)).toEqual(['도는 것']);
    expect(q.abort(waiting.id)).toBe(false);
    expect(q.abort(999)).toBe(false);
  });

  test('실행 중인 작업은 signal로 알리고, 중단 오류로 끝나면 ABORTED', async () => {
    const { q, store } = await setup();
    let seen: AbortSignal | null = null;
    q.handle('A', (_job, ctx) => {
      seen = ctx.signal;
      return new Promise((_, reject) =>
        ctx.signal.addEventListener('abort', () => reject(new AgentError('claude(agent) 중단됨', { aborted: true }))),
      );
    });
    q.handle('B', async () => 'b');
    q.start();
    const a = q.submit('A', 'p1', 'a', null);
    const b = q.submit('B', 'p1', 'b', null);
    await wait(5);
    expect(q.abort(a.id)).toBe(true);
    await q.idle();
    expect(seen!.aborted).toBe(true);
    expect(store.find(a.id)).toMatchObject({ status: 'ABORTED', error: '중단됨' });
    expect(store.events(a.id).at(-1)?.message).toBe('■ 중단됨');
    expect(store.find(b.id)?.status).toBe('DONE');
  });

  test('중단을 듣지 않고 끝낸 처리기도 ABORTED로 닫는다(결과는 남긴다). 결과가 온 실행의 토큰도 남긴다', async () => {
    const { q, store } = await setup();
    const usage = { input: 7, output: 1, cacheRead: 0, cacheCreate: 0, costUsd: 0.1 };
    q.handle('A', async (_job, ctx) => {
      await wait(20);
      expect(ctx.signal.aborted).toBe(true);
      return '그래도 끝남';
    });
    q.handle('B', async () => {
      throw new ClaudeRunError(
        'claude(agent) 중단됨',
        { sessionId: 's9', text: '', turns: 1, toolCalls: 0, durationMs: 1, model: null, usage },
        null,
        { aborted: true },
      );
    });
    q.start();
    const a = q.submit('A', 'p1', 'a', null);
    await wait(5);
    q.abort(a.id);
    await q.idle();
    expect(store.find(a.id)).toMatchObject({ status: 'ABORTED', result: '그래도 끝남' });
    const b = q.submit('B', 'p1', 'b', null);
    await q.idle();
    expect(store.find(b.id)).toMatchObject({ status: 'ABORTED', sessionId: 's9', inputTokens: 7, costUsd: 0.1 });
  });
});

describe('사용량 한도', () => {
  test('그 작업을 FAILED(한도 글·초기화 시각)로 닫고, 초기화 시각까지 줄을 멈췄다가 다시 돈다', async () => {
    const { q, store, got } = await setup();
    const until = new Date(Date.now() + 80);
    const runs: string[] = [];
    q.handle('A', async (job) => {
      runs.push(job.title);
      if (job.title === '한도') {
        throw new UsageLimitError("You've hit your session limit", until, 2);
      }
      return 'ok';
    });
    q.start();
    const limited = q.submit('A', 'p1', '한도', null);
    const next = q.submit('A', 'p1', '다음', null);
    await wait(20);
    expect(store.find(limited.id)).toMatchObject({ status: 'FAILED' });
    expect(store.find(limited.id)?.error).toStartWith('Claude 사용량 한도 도달 (초기화 ');
    expect(store.find(next.id)?.status).toBe('QUEUED');
    expect(q.status()).toMatchObject({ running: null, queued: 1, pausedUntil: until });
    expect(q.status().pauseReason).toContain("You've hit your session limit");
    expect(store.events(limited.id).map((e) => e.kind)).toEqual(['INFO', 'ERROR', 'INFO']);
    expect(store.events(limited.id).at(-1)?.message).toBe(`작업 큐를 멈춥니다(초기화 ${until.toISOString()}까지)`);
    // 멈춘 동안 넣은 작업도 기다린다
    const later = q.submit('A', 'p1', '나중', null);
    await wait(5);
    expect(runs).toEqual(['한도']);
    // 리셋 시각이 지나면 다시 돈다
    await wait(120);
    await q.idle();
    expect(runs).toEqual(['한도', '다음', '나중']);
    expect(store.find(later.id)?.status).toBe('DONE');
    expect(q.status().pausedUntil).toBeNull();
    const queueMessages = got.flatMap((m) => (m.type === 'queue' ? [m.status.pausedUntil] : []));
    expect(queueMessages).toEqual([until, null]);
  });

  test('손으로 다시 돌리거나, 기동 때 알고 있던 한도로 멈춰 둘 수 있다', async () => {
    const { q, store } = await setup();
    q.handle('A', async () => 'ok');
    q.pause(new Date(Date.now() + 60_000), '이전 실행의 한도');
    q.start();
    const j = q.submit('A', 'p1', 't', null);
    await wait(10);
    expect(store.find(j.id)?.status).toBe('QUEUED');
    expect(q.status().pauseReason).toBe('이전 실행의 한도');
    q.resume();
    await q.idle();
    expect(store.find(j.id)?.status).toBe('DONE');
  });
});

describe('멈춤 유지(다시 띄워도 초기화 시각까지 멈춘다)', () => {
  /** 같은 DB 위에 새 줄을 만든다(프로세스를 다시 띄운 것). */
  function restart(d: JobsDatabase) {
    const store = new JobStore(d.db);
    const events = new JobEvents();
    const q = new JobQueue(store, events);
    const got: JobEventMessage[] = [];
    events.subscribe((m) => got.push(m));
    opened.push({ d: { ...d, close: () => {} } as JobsDatabase, q });
    return { store, q, got };
  }

  test('한도로 멈춘 줄은 다시 띄운 뒤에도 초기화 시각까지 멈추고, 지나면 돌린다', async () => {
    const { d, q, store } = await setup();
    const until = new Date(Date.now() + 150);
    q.handle('A', async () => {
      throw new UsageLimitError("You've hit your session limit", until, 2);
    });
    q.start();
    q.submit('A', 'p1', '한도', null);
    await wait(20);
    expect(store.loadPause()).toEqual({ until, reason: expect.stringContaining('session limit') as unknown as string });
    await q.close();

    const next = restart(d);
    const runs: string[] = [];
    next.q.handle('A', async (job) => {
      runs.push(job.title);
      return 'ok';
    });
    const waiting = next.store.insert({ scope: 'p1', kind: 'A', title: '다음' });
    next.q.start();
    await wait(10);
    expect(runs).toEqual([]);
    expect(next.store.find(waiting.id)?.status).toBe('QUEUED');
    expect(next.q.status()).toMatchObject({ pausedUntil: until });
    expect(next.q.status().pauseReason).toContain('session limit');
    expect(next.got.some((m) => m.type === 'queue' && m.status.pausedUntil?.getTime() === until.getTime())).toBe(true);
    await wait(200);
    await next.q.idle();
    expect(runs).toEqual(['다음']);
    expect(next.store.loadPause()).toBeNull();
  });

  test('초기화 시각이 지난 멈춤은 기동 때 삭제하고 바로 돌린다', async () => {
    const { d, store } = await setup();
    store.savePause(new Date(Date.now() - 1_000), '지난 한도');
    const next = restart(d);
    next.q.handle('A', async () => 'ok');
    const j = next.store.insert({ scope: 'p1', kind: 'A', title: 't' });
    next.q.start();
    await next.q.idle();
    expect(next.store.find(j.id)?.status).toBe('DONE');
    expect(next.q.status().pausedUntil).toBeNull();
    expect(next.store.loadPause()).toBeNull();
  });

  test('손으로 다시 돌리면 남긴 멈춤도 지운다(다시 띄워도 멈추지 않는다)', async () => {
    const { d, q, store } = await setup();
    q.pause(new Date(Date.now() + 60_000), '한도');
    expect(store.loadPause()?.reason).toBe('한도');
    q.resume();
    expect(store.loadPause()).toBeNull();
    await q.close();
    const next = restart(d);
    next.q.start();
    expect(next.q.status().pausedUntil).toBeNull();
  });

  test('start() 전에 건 멈춤이 있으면 남긴 멈춤으로 덮지 않는다', async () => {
    const { d, store } = await setup();
    store.savePause(new Date(Date.now() + 60_000), '옛 한도');
    const next = restart(d);
    const mine = new Date(Date.now() + 120_000);
    next.q.pause(mine, '새 한도');
    next.q.start();
    expect(next.q.status()).toMatchObject({ pausedUntil: mine, pauseReason: '새 한도' });
    expect(next.store.loadPause()).toEqual({ until: mine, reason: '새 한도' });
  });

  test('멈춤을 남기거나 읽지 못해도 줄은 메모리의 멈춤으로 돈다', async () => {
    const { d, store } = await setup();
    const broken = Object.assign(new JobStore(d.db), {
      savePause: () => {
        throw new Error('잠김');
      },
      loadPause: () => {
        throw new Error('잠김');
      },
      clearPause: () => {
        throw new Error('잠김');
      },
    });
    const q = new JobQueue(broken, new JobEvents());
    opened.push({ d: { ...d, close: () => {} } as JobsDatabase, q });
    q.handle('A', async () => 'ok');
    q.start();
    q.pause(new Date(Date.now() + 60_000), '한도');
    const j = store.insert({ scope: 'p1', kind: 'A', title: 't' });
    await wait(10);
    expect(store.find(j.id)?.status).toBe('QUEUED');
    q.resume();
    await q.idle();
    expect(store.find(j.id)?.status).toBe('DONE');
  });
});

describe('기동 정리', () => {
  test('앞 프로세스가 돌리다 끊긴 작업은 FAILED로 닫고, 대기 중인 작업은 이어서 돌린다', async () => {
    const { q, store, got } = await setup();
    const interrupted = store.insert({ scope: 'p1', kind: 'A', title: '끊긴 것' });
    store.markRunning(interrupted.id);
    const waiting = store.insert({ scope: 'p1', kind: 'A', title: '대기 중인 것' });
    q.handle('A', async () => 'ok');
    expect(q.start().map((j) => j.id)).toEqual([interrupted.id]);
    await q.idle();
    expect(store.find(interrupted.id)).toMatchObject({ status: 'FAILED', error: '재시작으로 끊김' });
    expect(store.find(waiting.id)?.status).toBe('DONE');
    expect(got.some((m) => m.type === 'job' && m.job.id === interrupted.id && m.job.status === 'FAILED')).toBe(true);
  });
});

describe('이벤트', () => {
  test('상태 변화와 활동을 구독자에게 알리고, 실행 결과의 토큰을 남긴다', async () => {
    const { q, store, got } = await setup();
    q.handle('A', async (_job, ctx) => {
      ctx.emit('TOOL', 'Bash ls', null);
      ctx.emit('TOOL_RESULT', '↳ a', 'a');
      ctx.noteRun({ sessionId: 's1', usage: { input: 3, output: 4, cacheRead: 5, cacheCreate: 6, costUsd: 0.2 } });
      return { saved: 1 };
    });
    q.start();
    const j = q.submit('A', 'p1', 't', { x: 1 });
    await q.idle();
    const summary = got.map((m) =>
      m.type === 'job' ? `job:${m.job.status}` : m.type === 'activity' ? `activity:${m.event.message}` : `queue`,
    );
    expect(summary).toEqual([
      'job:QUEUED',
      'job:RUNNING',
      'activity:▶ 시작',
      'activity:Bash ls',
      'activity:↳ a',
      'job:RUNNING',
      'activity:■ 완료',
      'job:DONE',
    ]);
    expect(store.find(j.id)).toMatchObject({
      status: 'DONE',
      sessionId: 's1',
      inputTokens: 3,
      cacheCreateTokens: 6,
      costUsd: 0.2,
      result: { saved: 1 },
    });
  });

  test('오류로 끝난 실행(ClaudeRunError)의 토큰도 남긴다', async () => {
    const { q, store } = await setup();
    const usage = { input: 9, output: 2, cacheRead: 0, cacheCreate: 0, costUsd: null };
    q.handle('A', async () => {
      throw new ClaudeRunError(
        'claude(agent) 오류로 끝남: (오류) error_max_turns',
        { sessionId: 's2', text: '', turns: 80, toolCalls: 3, durationMs: 5, model: null, usage },
        'error_max_turns',
      );
    });
    q.start();
    const j = q.submit('A', 'p1', 't', null);
    await q.idle();
    expect(store.find(j.id)).toMatchObject({ status: 'FAILED', sessionId: 's2', inputTokens: 9, costUsd: null });
  });

  test('닫으면 더 실행하지 않고, 실행 중인 작업은 중단해 끝나기를 기다린다', async () => {
    const { q, store } = await setup();
    q.handle('A', (_job, ctx) => new Promise((resolve) => ctx.signal.addEventListener('abort', () => resolve('멈춤'))));
    q.start();
    const a = q.submit('A', 'p1', 'a', null);
    const b = q.submit('A', 'p1', 'b', null);
    await wait(5);
    await q.close();
    expect(store.find(a.id)?.status).toBe('ABORTED');
    expect(store.find(b.id)?.status).toBe('QUEUED');
    expect(() => q.submit('A', 'p1', 'c', null)).toThrow('작업 큐를 닫았습니다');
  });
});
