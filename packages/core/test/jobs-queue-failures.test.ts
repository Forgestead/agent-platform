import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ClaudeRunError } from '../src/claude/runner.ts';
import { type ClaudeRunResult, UsageLimitError } from '../src/claude/types.ts';
import { type JobEventMessage, JobEvents } from '../src/jobs/events.ts';
import { JobQueue } from '../src/jobs/queue.ts';
import type { Job, JobStatus } from '../src/jobs/schema.ts';
import { JobStore } from '../src/jobs/store.ts';
import { type JobsDatabase, openJobsDatabase } from './support/jobs-db.ts';

/** 작업 줄이 저장소 실패·같은 실행 결과·도구 id 를 다루는 법(검수 지적의 회귀 시험). */

/** 고른 메서드가 던지는 저장소. `finishFailures` 는 던질 남은 횟수. */
class FlakyStore extends JobStore {
  failNoteRun = false;
  failFind = false;
  /** 줄 선 작업을 읽는 것(nextQueued·queuedCount)이 던진다 — DB 가 잠긴 것처럼. */
  locked = false;
  finishFailures = 0;

  override nextQueued(): Job | null {
    if (this.locked) {
      throw new Error('database is locked(시험)');
    }
    return super.nextQueued();
  }

  override queuedCount(): number {
    if (this.locked) {
      throw new Error('database is locked(시험)');
    }
    return super.queuedCount();
  }

  override noteRun(id: number, run: Pick<ClaudeRunResult, 'sessionId' | 'usage'>): void {
    if (this.failNoteRun) {
      throw new Error('noteRun 실패(시험)');
    }
    super.noteRun(id, run);
  }

  override find(id: number): Job | null {
    if (this.failFind) {
      throw new Error('find 실패(시험)');
    }
    return super.find(id);
  }

  override finish(
    id: number,
    status: Exclude<JobStatus, 'QUEUED' | 'RUNNING'>,
    outcome: { readonly result?: unknown; readonly error?: string | null } = {},
  ): boolean {
    if (this.finishFailures > 0) {
      this.finishFailures--;
      throw new Error('finish 실패(시험)');
    }
    return super.finish(id, status, outcome);
  }
}

// 처리되지 않은 거부를 모은다(큐가 만든 것이 있으면 시험이 실패한다)
const rejections: unknown[] = [];
const onRejection = (reason: unknown) => rejections.push(reason);
beforeAll(() => process.on('unhandledRejection', onRejection));
afterAll(() => process.off('unhandledRejection', onRejection));

const opened: { d: JobsDatabase; q: JobQueue }[] = [];
afterEach(async () => {
  for (const { d, q } of opened.splice(0)) {
    await q.close();
    d.close();
  }
  expect(rejections).toEqual([]);
});

async function setup() {
  const d = await openJobsDatabase();
  const store = new FlakyStore(d.db);
  const events = new JobEvents();
  const q = new JobQueue(store, events);
  const got: JobEventMessage[] = [];
  events.subscribe((m) => got.push(m));
  opened.push({ d, q });
  return { store, q, got };
}

function runOf(sessionId: string, input: number): ClaudeRunResult {
  return {
    sessionId,
    text: '',
    turns: 1,
    toolCalls: 0,
    durationMs: 1,
    model: null,
    usage: { input, output: 1, cacheRead: 0, cacheCreate: 0, costUsd: 0.5 },
  };
}

/** 이벤트 루프를 몇 번 돌려 처리되지 않은 거부가 알려지게 한다. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('저장소가 던질 때', () => {
  test('오류 실행의 토큰 기록(noteRun)이 던져도 작업을 닫고 다음 작업을 돌린다', async () => {
    const { q, store } = await setup();
    q.handle('A', async () => {
      throw new ClaudeRunError('claude(agent) 오류로 끝남', runOf('s1', 5), 'error_max_turns');
    });
    q.handle('B', async () => 'B 끝');
    q.start();
    store.failNoteRun = true;
    const a = q.submit('A', 'p1', 'a', null);
    const b = q.submit('B', 'p1', 'b', null);
    await q.idle();
    await settle();
    store.failNoteRun = false;
    expect(store.find(a.id)).toMatchObject({ status: 'FAILED', error: 'claude(agent) 오류로 끝남', inputTokens: 0 });
    expect(store.find(b.id)).toMatchObject({ status: 'DONE', result: 'B 끝' });
  });

  test('닫기(finish)가 한 번 던지면 오류로라도 닫는다', async () => {
    const { q, store } = await setup();
    q.handle('A', async () => '끝');
    q.start();
    store.finishFailures = 1;
    const a = q.submit('A', 'p1', 'a', null);
    await q.idle();
    expect(store.find(a.id)).toMatchObject({ status: 'FAILED', error: '결과를 저장하지 못했습니다: finish 실패(시험)' });
  });

  test('오류로 닫기까지 던져도 처리되지 않은 거부 없이 다음 작업을 돌린다(그 작업은 RUNNING 으로 남아 다음 기동이 닫는다)', async () => {
    const { q, store } = await setup();
    q.handle('A', async () => {
      throw new Error('처리 실패');
    });
    q.handle('B', async () => 'B 끝');
    q.start();
    store.finishFailures = 2;
    const a = q.submit('A', 'p1', 'a', null);
    const b = q.submit('B', 'p1', 'b', null);
    await q.idle();
    await settle();
    expect(store.find(a.id)?.status).toBe('RUNNING');
    expect(store.find(b.id)).toMatchObject({ status: 'DONE', result: 'B 끝' });
    expect(q.status().running).toBeNull();
  });

  test('작업이 끝날 때 줄 선 수를 읽지 못해도(queuedCount) 처리되지 않은 거부 없이 기다리는 쪽을 풀어 준다', async () => {
    const { q, store } = await setup();
    const gate = Promise.withResolvers<void>();
    q.handle('A', async () => {
      await gate.promise;
      return '끝';
    });
    q.start();
    const a = q.submit('A', 'p1', 'a', null);
    await settle();
    // 도는 중에 기다리기 시작한다(이때는 줄 선 수를 읽지 않는다)
    let idle = false;
    const waiting = q.idle().then(() => (idle = true));
    store.locked = true;
    gate.resolve();
    await settle();
    await settle();
    expect(idle).toBe(true);
    await waiting;
    store.locked = false;
    expect(store.find(a.id)).toMatchObject({ status: 'DONE', result: '끝' });
    expect(q.status().running).toBeNull();
  });

  test('시작할 때 작업을 다시 읽지 못해도(find) 처리기를 돌리고 닫는다', async () => {
    const { q, store } = await setup();
    const seen: string[] = [];
    q.handle('A', async (job) => {
      seen.push(`${job.title}:${job.status}`);
      return '끝';
    });
    const a = q.submit('A', 'p1', 'a', null);
    store.failFind = true;
    q.start();
    await q.idle();
    store.failFind = false;
    expect(seen).toEqual(['a:RUNNING']);
    expect(store.find(a.id)).toMatchObject({ status: 'DONE', result: '끝' });
  });
});

describe('실행 결과 기록', () => {
  test('한도 오류(UsageLimitError)의 run 도 큐가 기록한다', async () => {
    const { q, store } = await setup();
    q.handle('A', async () => {
      throw new UsageLimitError('한도', new Date(Date.now() + 60_000), 2, runOf('s-limit', 11));
    });
    q.start();
    const a = q.submit('A', 'p1', 'a', null);
    await q.idle();
    expect(store.find(a.id)).toMatchObject({ status: 'FAILED', sessionId: 's-limit', inputTokens: 11, costUsd: 0.5 });
    q.resume();
  });

  test('같은 run 객체는 한 번만 더한다: 처리기가 기록하고 다시 던진 오류의 run, 두 번 부른 noteRun', async () => {
    const { q, store } = await setup();
    const thrown = runOf('s-dup', 7);
    const twice = runOf('s-twice', 3);
    q.handle('A', async (_job, ctx) => {
      ctx.noteRun(thrown);
      throw new ClaudeRunError('claude(agent) 오류로 끝남', thrown, null);
    });
    q.handle('B', async (_job, ctx) => {
      ctx.noteRun(twice);
      ctx.noteRun(twice);
      ctx.noteRun(runOf('s-twice', 3)); // 다른 객체는 다른 실행이다
      return null;
    });
    q.start();
    const a = q.submit('A', 'p1', 'a', null);
    const b = q.submit('B', 'p1', 'b', null);
    await q.idle();
    expect(store.find(a.id)).toMatchObject({ status: 'FAILED', inputTokens: 7, costUsd: 0.5 });
    expect(store.find(b.id)).toMatchObject({ status: 'DONE', inputTokens: 6, costUsd: 1 });
  });

  test('처리기의 기록이 실패한 run 은 큐가 다시 기록한다', async () => {
    const { q, store } = await setup();
    const run = runOf('s-retry', 4);
    q.handle('A', async (_job, ctx) => {
      store.failNoteRun = true;
      try {
        ctx.noteRun(run);
      } catch {
        // 처리기는 기록 실패를 넘기고 실행 오류를 던진다
      }
      store.failNoteRun = false;
      throw new ClaudeRunError('claude(agent) 오류로 끝남', run, null);
    });
    q.start();
    const a = q.submit('A', 'p1', 'a', null);
    await q.idle();
    expect(store.find(a.id)).toMatchObject({ status: 'FAILED', sessionId: 's-retry', inputTokens: 4 });
  });
});

test('활동의 도구 id(meta.toolUseId)를 이벤트에 남기고 알린다', async () => {
  const { q, store, got } = await setup();
  q.handle('A', async (_job, ctx) => {
    ctx.emit('TOOL', 'Bash ls', '{"toolUseId":"toolu_1","name":"Bash","input":{"command":"ls"}}', { toolUseId: 'toolu_1' });
    ctx.emit('TOOL_RESULT', '↳ a', 'a', { toolUseId: 'toolu_1' });
    ctx.emit('TEXT', '끝');
    return null;
  });
  q.start();
  const a = q.submit('A', 'p1', 'a', null);
  await q.idle();
  const tools = store.events(a.id).filter((e) => e.kind !== 'INFO');
  expect(tools.map((e) => [e.kind, e.toolUseId])).toEqual([
    ['TOOL', 'toolu_1'],
    ['TOOL_RESULT', 'toolu_1'],
    ['TEXT', null],
  ]);
  const published = got.flatMap((m) => (m.type === 'activity' && m.event.kind === 'TOOL' ? [m.event.toolUseId] : []));
  expect(published).toEqual(['toolu_1']);
});
