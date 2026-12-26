import { afterEach, beforeEach, expect, test } from 'bun:test';

import { type AppDatabase, openMemoryDatabase } from '../src/db/open.ts';
import { issueSession } from '../src/db/schema.ts';
import { automationReadiness } from '../src/issue/readiness.ts';

const NOW = new Date(Date.UTC(2026, 11, 26));
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

let database: AppDatabase;
let n = 0;
beforeEach(() => {
  database = openMemoryDatabase();
  n = 0;
});
afterEach(() => database.close());

/** 나중에 넣은 것이 최근 것이다. */
function add(count: number, fields: Partial<typeof issueSession.$inferInsert>): void {
  for (let i = 0; i < count; i++) {
    n++;
    database.db
      .insert(issueSession)
      .values({
        projectPath: 'acme/shop',
        issueNumber: n,
        state: 'DONE',
        stacks: 'spring,java',
        createdAt: new Date(NOW.getTime() - 86_400_000 + n),
        ...fields,
      })
      .run();
  }
}

const gate = (wouldMerge: boolean, extra: object = {}): string =>
  JSON.stringify({ headSha: HEAD, mode: 'observe', wouldMerge, items: [], at: NOW.toISOString(), ...extra });
const merged = { mergeGate: gate(true), mergeKind: 'human_button', headSha: HEAD };
const read = () => automationReadiness(database.db, NOW);

test('기록이 없으면 추천하지 않는다', () => {
  add(1, {});
  expect(read()).toMatchObject({ groups: [], design: false, merge: false });
});

test('최근 10건을 모두 그대로 넘겼으면 추천하고, 그보다 오래된 수정은 보지 않는다', () => {
  add(1, { designCheck: 'changed' });
  add(9, { designCheck: 'approved', ...merged });
  expect(read().groups[0]).toMatchObject({ design: { total: 10, asIs: 9, ready: false }, merge: { total: 9, asIs: 9, ready: false } });
  add(1, { designCheck: 'approved', ...merged });
  expect(read()).toMatchObject({
    groups: [{ stacks: ['java', 'spring'], projects: ['acme/shop'], design: { total: 10, asIs: 10, ready: true } }],
    design: true,
    merge: true,
  });
});

test('기준을 넘지 못한 스택이 있으면 설정을 추천하지 않는다', () => {
  add(10, { designCheck: 'approved' });
  add(1, { designCheck: 'approved', projectPath: 'acme/web', stacks: 'vue' });
  const r = read();
  expect(r.groups.map((g) => g.design.ready).sort()).toEqual([false, true]);
  expect(r.design).toBe(false);
});

test('스택을 찾지 못한 프로젝트는 기록이 차도 추천하지 않는다', () => {
  add(5, { designCheck: 'approved', stacks: '' });
  add(5, { designCheck: 'approved', stacks: null });
  expect(read()).toMatchObject({ groups: [{ stacks: [], design: { total: 10, asIs: 10, ready: false } }], design: false });
});

test('설계안: 답을 기다리는 것은 세지 않고, 답하지 않고 중단한 것은 그대로 넘기지 않은 것이다', () => {
  add(1, { designCheck: 'clear', state: 'DESIGN_WAIT' });
  expect(read().groups).toEqual([]);
  add(1, { designCheck: 'clear', state: 'ABORTED' });
  expect(read().groups[0]!.design).toMatchObject({ total: 1, asIs: 0 });
});

test('PR: 첫 평가의 커밋 그대로 병합한 것만 그대로 넘긴 것이다', () => {
  add(1, merged);
  // 병합 전에 커밋이 달라짐
  add(1, { ...merged, headSha: OTHER });
  add(1, { ...merged, headSha: OTHER, mergeGate: gate(true, { headSha: OTHER, first: { headSha: HEAD, wouldMerge: true, at: '' } }) });
  // 병합하지 않고 닫음
  add(1, { ...merged, mergeKind: null, state: 'ABORTED' });
  // 세지 않는 것: 병합 대기, 보류로 본 PR, 켬에서 평가한 PR, 읽을 수 없는 기록
  add(1, { ...merged, mergeKind: null, state: 'MERGE_WAIT' });
  add(1, { ...merged, mergeGate: gate(false) });
  add(1, { ...merged, mergeGate: gate(true, { mode: 'on' }), mergeKind: 'auto' });
  add(1, { ...merged, mergeGate: '{' });
  expect(read().groups[0]!.merge).toEqual({ total: 4, asIs: 1, ready: false });
});

test('180일보다 오래된 기록은 보지 않는다', () => {
  add(10, { designCheck: 'approved', createdAt: new Date(NOW.getTime() - 181 * 86_400_000) });
  expect(read().groups).toEqual([]);
});
