import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { callTool, services, type TestServices } from './support/services.ts';

let f: Fixture;
let s: TestServices;
beforeEach(() => {
  f = fixture();
  s = services(f);
});
afterEach(() => f.cleanup());

test('record_finding: 한 줄로 남기고, 대화의 발견은 출처가 그 작업', async () => {
  const p = f.project();
  const out = await callTool(s, { projectId: p.id, jobId: 12, kind: 'CHAT' }, 'record_finding', {
    text: '작은 모델도\n충분하다',
    sourceKind: 'CHAT',
  });
  expect(out.isError).toBe(false);
  expect(s.records.findings(p.id)[0]).toMatchObject({ text: '작은 모델도 충분하다', sourceKind: 'CHAT', sourceId: '12', jobId: 12 });
});

test('record_finding: 논문, 실험 출처 id 는 그 프로젝트에 있어야 한다', async () => {
  const p = f.project();
  const ref = s.references.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  expect(
    (await callTool(s, { projectId: p.id }, 'record_finding', { text: '논문 발견', sourceKind: 'PAPER', sourceId: String(ref.id) }))
      .isError,
  ).toBe(false);
  expect((await callTool(s, { projectId: p.id }, 'record_finding', { text: 'x', sourceKind: 'PAPER', sourceId: '999' })).text).toContain(
    '참고 문헌 id 999',
  );
  expect((await callTool(s, { projectId: p.id }, 'record_finding', { text: 'x', sourceKind: 'EXPERIMENT', sourceId: '5' })).text).toContain(
    '실험 id 5',
  );
  expect((await callTool(s, { projectId: p.id }, 'record_finding', { text: 'x', sourceKind: 'PAPER', sourceId: 'abc' })).text).toContain(
    '숫자여야',
  );
  expect((await callTool(s, { projectId: p.id }, 'record_finding', { text: 'x', sourceKind: 'BLOG' })).isError).toBe(true);
  expect((await callTool(s, { projectId: p.id }, 'record_finding', { text: '', sourceKind: 'CHAT' })).isError).toBe(true);
  expect(s.records.findings(p.id).map((r) => r.text)).toEqual(['논문 발견']);
});

test('add_todo: Claude 가 남긴 할 일, 빈 글은 거부', async () => {
  const p = f.project();
  expect((await callTool(s, { projectId: p.id, jobId: 3 }, 'add_todo', { text: '관련 연구 표 정리' })).isError).toBe(false);
  expect((await callTool(s, { projectId: p.id }, 'add_todo', { text: '   ' })).isError).toBe(true);
  expect((await callTool(s, { projectId: p.id }, 'add_todo', { text: 'x'.repeat(201) })).isError).toBe(true);
  expect(s.records.todos(p.id)).toMatchObject([{ text: '관련 연구 표 정리', origin: 'CLAUDE', done: false, jobId: 3 }]);
});

test('set_stage: 정해진 단계만', async () => {
  const p = f.project();
  expect((await callTool(s, { projectId: p.id, jobId: 1 }, 'set_stage', { stage: 'HYPOTHESIS' })).isError).toBe(false);
  expect(s.projects.get(p.id).stage).toBe('HYPOTHESIS');
  expect((await callTool(s, { projectId: p.id }, 'set_stage', { stage: '가설' })).isError).toBe(true);
  expect(f.changes.some((c) => c.kind === 'stage' && c.jobId === 1)).toBe(true);
});

test('할 일: 열린 것 먼저, 끝낸 것은 뒤로', () => {
  const p = f.project();
  const a = s.records.addTodo(p.id, 'A', 'USER');
  s.records.addTodo(p.id, 'B', 'USER');
  s.records.setTodoDone(a.id, true);
  expect(s.records.todos(p.id).map((t) => [t.text, t.done])).toEqual([
    ['B', false],
    ['A', true],
  ]);
  s.records.removeTodo(a.id);
  expect(s.records.todos(p.id).length).toBe(1);
});

test('record_finding: 출처 「직접」(USER)은 사람만 적는다', async () => {
  const p = f.project();
  const out = await callTool(s, { projectId: p.id, kind: 'CHAT' }, 'record_finding', { text: '흉내', sourceKind: 'USER' });
  expect(out.isError).toBe(true);
  expect(s.records.findings(p.id)).toEqual([]);
});
