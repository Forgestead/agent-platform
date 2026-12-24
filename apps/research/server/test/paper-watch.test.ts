import { rmSync } from 'node:fs';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { PaperWatchView } from '../src/api/views.ts';
import { shellStatus } from '../src/shell/status.ts';
import { PaperWatchService } from '../src/watch/paper-watch.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { httpRig } from './support/http.ts';
import { type JobRig, jobRig } from './support/jobs.ts';

let f: Fixture;
let rig: JobRig;
let now: Date;
let watch: PaperWatchService;
/** 이 PC 의 시간대로 2026-11-<day>. 2026-11-16 은 월요일. */
const at = (day: number, hour: number) => new Date(2026, 10, day, hour);
beforeEach(() => {
  f = fixture();
  rig = jobRig(f);
  now = at(14, 12);
  watch = new PaperWatchService(f.database.db, f.events, f.projects, rig.s.candidates, rig.jobs, () => now.getTime());
});
afterEach(async () => {
  await rig.jobs.close();
  f.cleanup();
});

const input = { keywords: ['GNN', ' GNN ', 'causal  inference'], days: ['MON'], runAt: '09:00', enabled: true };
const paper = (title: string, n: number) => ({
  title,
  authors: ['A B'],
  url: `https://arxiv.org/abs/2611.0000${n}`,
  summary: 's',
  reason: 'r',
  relevance: 3,
});

test('때가 되면 한 번 검색하고, 다음에는 지난번 뒤에 나온 것만 찾는다', async () => {
  const p = f.project();
  expect(watch.view(p.id)).toMatchObject({ enabled: false, days: ['MON'], runAt: '09:00', nextRunAt: null });
  expect(watch.save(p.id, input)).toMatchObject({ keywords: ['GNN', 'causal inference'], nextRunAt: at(16, 9).getTime() });
  watch.tick();
  expect(rig.jobs.list(p.id)).toEqual([]);

  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__add_candidate', paper('First paper', 1));
  });
  now = at(16, 9);
  watch.tick();
  watch.tick();
  await rig.idle();
  expect(rig.jobs.list(p.id)).toHaveLength(1);
  // 처음은 30일 앞부터
  expect(rig.requests[0]?.prompt).toContain('2026-10-17 뒤에');
  expect(watch.view(p.id)).toMatchObject({ lastStatus: 'DONE', lastFound: 1, lastError: null, nextRunAt: at(23, 9).getTime() });

  // 다음 주: 지난번의 7일 앞부터, 이미 찾은 후보를 싣는다. 있던 후보를 또 남겨도 새로 찾은 것으로 세지 않는다
  now = at(23, 10);
  watch.tick();
  await rig.idle();
  expect(rig.requests[1]?.prompt).toContain('2026-11-09 뒤에');
  expect(rig.requests[1]?.prompt).toContain('- First paper');
  expect(watch.view(p.id).lastFound).toBe(0);
  expect(rig.s.candidates.list(p.id)).toHaveLength(1);
});

test('지난번 검색이 줄에 있으면 쌓지 않고, 실패했으면 그 기간을 다시 본다', async () => {
  const p = f.project();
  watch.save(p.id, { ...input, days: [] });
  const release = Promise.withResolvers<void>();
  rig.respond(
    async () => {
      await release.promise;
      throw new Error('끊김');
    },
    () => ({}),
  );
  now = at(16, 9);
  watch.tick();
  now = at(17, 9);
  watch.tick();
  expect(rig.jobs.list(p.id)).toHaveLength(1);
  release.resolve();
  await rig.idle();
  expect(watch.view(p.id)).toMatchObject({ lastStatus: 'FAILED' });
  watch.tick();
  await rig.idle();
  expect(rig.requests[1]?.prompt).toContain('2026-10-18 뒤에');
});

test('폴더가 없어 시작하지 못하면 이유를 남기고 그날은 되풀이하지 않는다', () => {
  const p = f.project();
  watch.save(p.id, input);
  rmSync(p.root, { recursive: true });
  now = at(16, 9);
  watch.tick();
  const { lastError, lastRunAt, nextRunAt } = watch.view(p.id);
  expect(lastError).not.toBeNull();
  expect([lastRunAt, nextRunAt]).toEqual([null, at(23, 9).getTime()]);
});

test('받을 수 없는 설정은 거부하고, 끄면 돌지 않는다', () => {
  const p = f.project();
  for (const bad of [{ keywords: [' '] }, { runAt: '9시' }, { days: ['X'] }, { keywords: Array.from({ length: 11 }, (_, i) => `k${i}`) }]) {
    expect(() => watch.save(p.id, { ...input, ...bad })).toThrow();
  }
  watch.save(p.id, input);
  watch.save(p.id, { ...input, keywords: [], enabled: false });
  now = at(16, 9);
  watch.tick();
  expect(rig.jobs.list(p.id)).toEqual([]);
});

test('API 로 저장하고, 새 논문을 찾았을 때만 통합 화면에 알린다', async () => {
  const r = httpRig();
  try {
    const p = await r.project();
    const url = `/api/projects/${p.id}/paper-watch`;
    expect(await r.json<PaperWatchView>('PUT', url, input, 200)).toMatchObject({ enabled: true });
    expect((await r.call('PUT', url, { ...input, runAt: 'x' })).status).toBe(400);
    expect(await r.json<PaperWatchView>('GET', url)).toMatchObject({ keywords: ['GNN', 'causal inference'] });
    r.respond(
      () => ({}),
      async (_req, tools) => {
        await tools.call('mcp__research__add_candidate', paper('New paper', 2));
      },
    );
    r.s.jobs.searchNew(p.id, ['GNN'], new Date());
    await r.idle();
    expect(shellStatus(r.s).notices).toEqual([]);
    r.s.jobs.searchNew(p.id, ['GNN'], new Date());
    await r.idle();
    expect(shellStatus(r.s).notices).toMatchObject([
      { title: '새 논문 후보 1편을 찾았습니다', href: `/literature?project=${p.id}&tab=search`, push: '작업 완료' },
    ]);
  } finally {
    await r.close();
  }
});
