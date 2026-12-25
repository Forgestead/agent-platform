import { afterEach, expect, test } from 'bun:test';

import { UsageLimitError } from '../src/claude/types.ts';
import { type JobEventMessage, JobEvents } from '../src/jobs/events.ts';
import { JobLanes } from '../src/jobs/lanes.ts';
import { JobStore } from '../src/jobs/store.ts';
import { wait } from '../src/testing/messages.ts';
import { type JobsDatabase, openJobsDatabase } from './support/jobs-db.ts';

const opened: { d: JobsDatabase; lanes: JobLanes }[] = [];
afterEach(async () => {
  for (const { lanes } of opened) {
    await lanes.close();
  }
  for (const d of new Set(opened.splice(0).map((o) => o.d))) {
    d.close();
  }
});

async function setup(d?: JobsDatabase) {
  d ??= await openJobsDatabase();
  const events = new JobEvents();
  const got: JobEventMessage[] = [];
  events.subscribe((m) => got.push(m));
  const lanes = new JobLanes(d.db, events, [['CHAT', 'CHAT_RUN'], ['MANAGER']]);
  opened.push({ d, lanes });
  return { d, lanes, got, store: new JobStore(d.db) };
}

/** 손으로 끝내는 처리기. */
function gate() {
  const started: string[] = [];
  const done = new Map<string, PromiseWithResolvers<unknown>>();
  return {
    started,
    handler: (job: { readonly title: string }) => {
      started.push(job.title);
      const p = Promise.withResolvers<unknown>();
      done.set(job.title, p);
      return p.promise;
    },
    release: (title: string) => done.get(title)!.resolve(null),
    fail: (title: string, e: unknown) => done.get(title)!.reject(e),
  };
}

const KINDS = ['LONG', 'CHAT', 'CHAT_RUN', 'MANAGER'];

test('긴 작업이 도는 동안 대화가 돌고, 같은 곁줄의 두 종류는 차례를 지킨다', async () => {
  const { lanes, store } = await setup();
  const g = gate();
  KINDS.forEach((k) => lanes.handle(k, g.handler));
  lanes.start();
  const long = lanes.submit('LONG', 'p', '실험', {});
  lanes.submit('LONG', 'p', '분석', {});
  const chat = lanes.submit('CHAT', 'p', '대화 1', {});
  const chat2 = lanes.submit('CHAT_RUN', 'p', '대화 2', {});
  lanes.submit('MANAGER', 'p', 'Manager', {});
  await wait(5);
  expect(g.started).toEqual(['실험', '대화 1', 'Manager']);
  expect(lanes.runningCount()).toBe(3);
  expect(lanes.status()).toEqual({ running: long.id, queued: 2, pausedUntil: null, pauseReason: null });
  g.release('대화 1');
  await wait(5);
  expect(store.find(chat.id)?.status).toBe('DONE');
  expect(g.started.at(-1)).toBe('대화 2');
  // 중단은 그 작업이 도는 줄에만 간다
  expect(lanes.abort(chat2.id)).toBe(true);
  g.release('대화 2');
  await wait(5);
  expect(store.find(chat2.id)?.status).toBe('ABORTED');
  expect(store.find(long.id)?.status).toBe('RUNNING');
  expect(lanes.abort(9999)).toBe(false);
  g.release('Manager');
  g.release('실험');
  await wait(5);
  g.release('분석');
  await lanes.idle();
  expect(lanes.runningCount()).toBe(0);
});

test('곁줄이 사용량 한도에 걸리면 모든 줄이 멈추고 한 번만 알리며, 함께 다시 돈다', async () => {
  const { lanes, got, store } = await setup();
  const g = gate();
  KINDS.forEach((k) => lanes.handle(k, g.handler));
  lanes.start();
  lanes.submit('CHAT', 'p', '대화', {});
  await wait(5);
  const until = new Date(Date.now() + 60_000);
  g.fail('대화', new UsageLimitError('5시간 한도', until, null as never));
  await wait(5);
  lanes.submit('LONG', 'p', '실험', {});
  lanes.submit('MANAGER', 'p', 'Manager', {});
  await wait(5);
  expect(g.started).toEqual(['대화']);
  expect(lanes.status().pausedUntil).toEqual(until);
  // 원래 줄이 남겨 재시작 뒤에도 이어진다
  expect(store.loadPause()?.until).toEqual(until);
  expect(got.filter((m) => m.type === 'queue')).toHaveLength(1);
  lanes.resume();
  await wait(5);
  // 줄끼리는 차례가 없다
  expect(g.started.toSorted()).toEqual(['Manager', '대화', '실험']);
  expect(store.loadPause()).toBeNull();
  expect(got.filter((m) => m.type === 'queue')).toHaveLength(2);
  g.release('실험');
  g.release('Manager');
  await lanes.idle();
});

test('기동: 끊긴 작업은 줄을 가리지 않고 닫고, 되살린 멈춤을 곁줄도 따른다', async () => {
  const { d, store } = await setup();
  const long = store.insert({ kind: 'LONG', scope: 'p', title: '실험' });
  const chat = store.insert({ kind: 'CHAT', scope: 'p', title: '대화' });
  store.markRunning(long.id);
  store.markRunning(chat.id);
  store.savePause(new Date(Date.now() + 60_000), '5시간 한도');
  store.insert({ kind: 'CHAT', scope: 'p', title: '기다리던 대화' });
  const { lanes } = await setup(d);
  const g = gate();
  KINDS.forEach((k) => lanes.handle(k, g.handler));
  let seen = 0;
  const closed = lanes.start((c) => (seen = c.length));
  expect(closed.map((j) => j.id).sort()).toEqual([long.id, chat.id]);
  expect(seen).toBe(2);
  await wait(5);
  expect(g.started).toEqual([]);
  lanes.resume();
  await wait(5);
  expect(g.started).toEqual(['기다리던 대화']);
  g.release('기다리던 대화');
  await lanes.idle();
});

test('idle: 한 줄의 작업이 다른 줄에 넣은 일까지 기다린다. 한 종류를 두 줄에 적지 못한다', async () => {
  const { lanes, d } = await setup();
  const ran: string[] = [];
  lanes.handle('MANAGER', async (job) => {
    await wait(2);
    ran.push(job.title);
    if (job.title === '첫') {
      lanes.submit('LONG', 'p', '일', {});
    }
  });
  lanes.handle('LONG', async () => {
    await wait(2);
    ran.push('일');
    lanes.submit('MANAGER', 'p', '끝', {});
  });
  lanes.start();
  lanes.submit('MANAGER', 'p', '첫', {});
  await lanes.idle();
  expect(ran).toEqual(['첫', '일', '끝']);
  expect(() => new JobLanes(d.db, new JobEvents(), [['CHAT'], ['CHAT']])).toThrow('두 줄');
});

test('막은 작업은 줄에 두고 뒤의 것을 먼저 돌리며, 풀고 깨우면 돈다', async () => {
  const d = await openJobsDatabase();
  let closed = true;
  const holds = (j: { readonly input: unknown }) => closed && (j.input as { auto?: boolean }).auto === true;
  const lanes = new JobLanes(d.db, new JobEvents(), [['CHAT']], { holds });
  opened.push({ d, lanes });
  const started: string[] = [];
  ['LONG', 'CHAT'].forEach((k) => lanes.handle(k, (j) => Promise.resolve(started.push(j.title))));
  lanes.start();
  lanes.submit('LONG', 'p', '자동', { auto: true });
  lanes.submit('CHAT', 'p', '자동 대화', { auto: true });
  lanes.submit('LONG', 'p', '사람', {});
  // 막은 작업만 남으면 쉬는 것으로 본다(기다리는 쪽을 묶어 두지 않는다)
  await lanes.idle();
  expect(started).toEqual(['사람']);
  expect(lanes.status().queued).toBe(2);
  closed = false;
  lanes.wake();
  await lanes.idle();
  expect(started).toEqual(['사람', '자동', '자동 대화']);
});
