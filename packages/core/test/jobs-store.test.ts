import { afterEach, describe, expect, test } from 'bun:test';
import { getTableConfig } from 'drizzle-orm/sqlite-core';

import { type JobEventMessage, JobEvents } from '../src/jobs/events.ts';
import { job, JOB_STATUSES, jobEvent } from '../src/jobs/schema.ts';
import { INTERRUPTED_MESSAGE, JobStore, MAX_DETAIL, MAX_MESSAGE } from '../src/jobs/store.ts';
import { type JobsDatabase, jobsMigrations, openJobsDatabase } from './support/jobs-db.ts';

const opened: JobsDatabase[] = [];
async function store(now: () => number = () => 1_000): Promise<{ s: JobStore; d: JobsDatabase }> {
  const d = await openJobsDatabase();
  opened.push(d);
  return { s: new JobStore(d.db, now), d };
}
afterEach(() => {
  for (const d of opened.splice(0)) {
    d.close();
  }
});

describe('테이블', () => {
  test('job·job_event 의 컬럼(설계 3.3)', async () => {
    expect(getTableConfig(job).columns.map((c) => c.name)).toEqual([
      'id',
      'scope',
      'kind',
      'title',
      'status',
      'input',
      'result',
      'error',
      'session_id',
      'input_tokens',
      'output_tokens',
      'cache_read_tokens',
      'cache_create_tokens',
      'cost_usd',
      'created_at',
      'started_at',
      'finished_at',
    ]);
    expect(getTableConfig(jobEvent).columns.map((c) => c.name)).toEqual(['id', 'job_id', 'at', 'kind', 'message', 'detail', 'tool_use_id']);
    expect(JOB_STATUSES).toEqual(['QUEUED', 'RUNNING', 'DONE', 'FAILED', 'ABORTED']);
    const [migration] = await jobsMigrations();
    expect(migration!.sql).toContain('CREATE TABLE `job`');
    expect(migration!.sql).toContain('CREATE TABLE `job_event`');
  });
});

describe('작업 저장', () => {
  test('넣으면 줄을 선다(입력은 JSON 으로 그대로 읽힌다)', async () => {
    const { s } = await store();
    const j = s.insert({ scope: 'p1', kind: 'ANALYZE', title: '논문 분석', input: { paperId: 7, tags: ['a'] } });
    expect(j).toMatchObject({
      id: 1,
      scope: 'p1',
      kind: 'ANALYZE',
      title: '논문 분석',
      status: 'QUEUED',
      input: { paperId: 7, tags: ['a'] },
    });
    expect(j).toMatchObject({
      result: null,
      error: null,
      sessionId: null,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreateTokens: 0,
      costUsd: null,
    });
    expect(j.createdAt).toEqual(new Date(1_000));
    expect(j.startedAt).toBeNull();
    expect(s.find(1)).toEqual(j);
    expect(s.find(99)).toBeNull();
  });

  test('줄 선 것 중 가장 먼저 넣은 것, 시작·끝 표시는 상태가 맞을 때만', async () => {
    let at = 1_000;
    const { s } = await store(() => at);
    s.insert({ scope: 'p1', kind: 'A', title: '하나' });
    s.insert({ scope: 'p1', kind: 'A', title: '둘' });
    expect(s.nextQueued()?.title).toBe('하나');
    at = 2_000;
    expect(s.markRunning(1)).toBe(true);
    expect(s.markRunning(1)).toBe(false);
    expect(s.nextQueued()?.title).toBe('둘');
    expect(s.find(1)).toMatchObject({ status: 'RUNNING', startedAt: new Date(2_000) });
    at = 3_000;
    expect(s.finish(1, 'DONE', { result: { ok: true } })).toBe(true);
    // 이미 끝난 것은 다시 닫지 않는다
    expect(s.finish(1, 'FAILED', { error: 'x' })).toBe(false);
    expect(s.find(1)).toMatchObject({ status: 'DONE', result: { ok: true }, error: null, finishedAt: new Date(3_000) });
  });

  test('실행 결과의 토큰·비용은 더하고, 세션은 마지막 것', async () => {
    const { s } = await store();
    s.insert({ scope: 'p1', kind: 'A', title: 't' });
    const usage = { input: 1, output: 2, cacheRead: 3, cacheCreate: 4, costUsd: null };
    s.noteRun(1, { sessionId: 's1', usage });
    expect(s.find(1)).toMatchObject({ sessionId: 's1', inputTokens: 1, costUsd: null });
    s.noteRun(1, { sessionId: 's2', usage: { ...usage, costUsd: 0.5 } });
    s.noteRun(1, { sessionId: 's2', usage: { ...usage, costUsd: 0.25 } });
    expect(s.find(1)).toMatchObject({
      sessionId: 's2',
      inputTokens: 3,
      outputTokens: 6,
      cacheReadTokens: 9,
      cacheCreateTokens: 12,
      costUsd: 0.75,
    });
  });

  test('목록: 새것부터, 묶음·종류·상태로 거르고 개수를 자른다', async () => {
    const { s } = await store();
    s.insert({ scope: 'p1', kind: 'A', title: '1' });
    s.insert({ scope: 'p2', kind: 'B', title: '2' });
    s.insert({ scope: 'p1', kind: 'B', title: '3' });
    s.finish(1, 'ABORTED', { error: '중단됨' });
    expect(s.list().map((j) => j.title)).toEqual(['3', '2', '1']);
    expect(s.list({ scope: 'p1' }).map((j) => j.title)).toEqual(['3', '1']);
    expect(s.list({ kinds: ['B'] }).map((j) => j.title)).toEqual(['3', '2']);
    expect(s.list({ statuses: ['QUEUED'] }).map((j) => j.title)).toEqual(['3', '2']);
    expect(s.list({ limit: 1 }).map((j) => j.title)).toEqual(['3']);
    expect(s.list({ kinds: [] })).toEqual([]);
  });

  test('기동 때 RUNNING 으로 남은 작업을 「재시작으로 끊김」 FAILED 로 닫고, 그 사실을 이벤트로 남긴다', async () => {
    const { s } = await store();
    s.insert({ scope: 'p1', kind: 'A', title: '돌던 것' });
    s.insert({ scope: 'p1', kind: 'A', title: '줄 선 것' });
    s.markRunning(1);
    expect(INTERRUPTED_MESSAGE).toBe('재시작으로 끊김');
    const closed = s.failInterrupted();
    expect(closed.map((j) => j.id)).toEqual([1]);
    expect(s.find(1)).toMatchObject({ status: 'FAILED', error: '재시작으로 끊김', finishedAt: new Date(1_000) });
    expect(s.find(2)?.status).toBe('QUEUED');
    expect(s.events(1).map((e) => [e.kind, e.message])).toEqual([['ERROR', '재시작으로 끊김']]);
    expect(s.failInterrupted()).toEqual([]);
  });
});

describe('작업 이벤트', () => {
  test('붙이고 차례대로 읽는다(이어 읽기·개수)', async () => {
    const { s } = await store();
    s.insert({ scope: 'p1', kind: 'A', title: 't' });
    s.insert({ scope: 'p1', kind: 'A', title: 'u' });
    const first = s.appendEvent(1, 'TOOL', 'Bash ls', null);
    s.appendEvent(2, 'INFO', '다른 작업', null);
    s.appendEvent(1, 'TOOL_RESULT', '↳ a', 'a\nb', 'toolu_1');
    expect(first).toEqual({ id: 1, jobId: 1, at: new Date(1_000), kind: 'TOOL', message: 'Bash ls', detail: null, toolUseId: null });
    // 실행기 활동은 TOOL 과 TOOL_RESULT 를 짝짓는 도구 id 를 남긴다
    expect(s.events(1).map((e) => e.toolUseId)).toEqual([null, 'toolu_1']);
    expect(s.events(1).map((e) => e.message)).toEqual(['Bash ls', '↳ a']);
    expect(s.events(1, { afterId: 1 }).map((e) => e.detail)).toEqual(['a\nb']);
    expect(s.events(1, { limit: 1 })).toHaveLength(1);
  });

  test('긴 글은 자른다: 한 줄은 앞부분, 본문은 앞과 끝(명령 출력의 끝을 남긴다)', async () => {
    const { s } = await store();
    s.insert({ scope: 'p1', kind: 'A', title: 't' });
    const lines = Array.from({ length: 5000 }, (_, i) => `줄 ${i}`).join('\n');
    const e = s.appendEvent(1, 'TOOL_RESULT', 'x'.repeat(MAX_MESSAGE + 10), lines);
    expect(e.message).toBe(`${'x'.repeat(MAX_MESSAGE)}…`);
    expect(e.detail!.length).toBeLessThan(MAX_DETAIL + 50);
    expect(e.detail!.startsWith('줄 0\n')).toBe(true);
    expect(e.detail!.endsWith('줄 4999')).toBe(true);
    expect(e.detail).toContain('…(중략)…');
  });

  test('작업을 지우면 이벤트도 지워진다', async () => {
    const { s, d } = await store();
    s.insert({ scope: 'p1', kind: 'A', title: 't' });
    s.appendEvent(1, 'INFO', 'a', null);
    d.sqlite.run('DELETE FROM job WHERE id = 1');
    expect(s.events(1)).toEqual([]);
  });
});

describe('구독', () => {
  test('받고, 그만 받고, 던지는 구독자만 뺀다', () => {
    const events = new JobEvents();
    const got: string[] = [];
    const stop = events.subscribe((m) => got.push(m.type));
    events.subscribe(() => {
      throw new Error('화면이 닫혔다');
    });
    const message: JobEventMessage = { type: 'queue', status: { running: null, queued: 0, pausedUntil: null, pauseReason: null } };
    events.publish(message);
    events.publish(message);
    expect(got).toEqual(['queue', 'queue']);
    expect(events.size).toBe(1);
    stop();
    events.publish(message);
    expect(got).toHaveLength(2);
    expect(events.size).toBe(0);
  });
});
