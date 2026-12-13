import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { contextPrompt } from '../src/jobs/context-prompt.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { services, type TestServices } from './support/services.ts';

let f: Fixture;
let s: TestServices;
beforeEach(() => {
  f = fixture();
  s = services(f);
});
afterEach(() => f.cleanup());

test('덧붙임: 개요 요약, 참고 문헌(키, 제목, 분석 여부), 최근 발견 5개, 열린 할 일, 기록 원칙', () => {
  const p = f.project('긴 문맥 연구');
  f.projects.writeResearchMd(p.id, '## 연구 질문\n작은 모델의 긴 문맥\n');
  const a = s.references.addPdf(p.id, 'alpha.pdf', tinyPdf(['x']));
  s.references.addPdf(p.id, 'beta.pdf', tinyPdf(['y']));
  s.references.setStatus(a.id, 'DONE');
  for (let i = 1; i <= 7; i++) {
    s.records.addFinding(p.id, { text: `발견 ${i}`, sourceKind: 'CHAT', sourceId: null });
  }
  const done = s.records.addTodo(p.id, '끝낸 일', 'USER');
  s.records.setTodoDone(done.id, true);
  s.records.addTodo(p.id, '열린 일', 'CLAUDE');
  const text = contextPrompt({
    project: f.projects.get(p.id),
    researchMd: f.projects.readResearchMd(p.id).text,
    references: s.references.list(p.id),
    findings: s.records.findings(p.id),
    todos: s.records.todos(p.id).filter((t) => !t.done),
    experiments: [],
  });
  expect(text).toContain('「긴 문맥 연구」');
  expect(text).toContain('작은 모델의 긴 문맥');
  expect(text).toContain(`- id ${a.id}, \`alpha\`, alpha: 분석함`);
  expect(text).toContain('`beta`, beta: 분석 전');
  expect(text).toContain('- 발견 7');
  expect(text).toContain('- 발견 3');
  expect(text).not.toContain('- 발견 2');
  expect(text).toContain('- 열린 일');
  expect(text).not.toContain('끝낸 일');
  expect(text).toContain('긴 글 대신 기록 도구(mcp__research__*)로 남긴다');
  expect(text).toContain('5줄 이내');
});

test('개요가 없으면 없다고 적는다', () => {
  const p = f.project();
  const text = contextPrompt({ project: f.projects.get(p.id), researchMd: null, references: [], findings: [], todos: [], experiments: [] });
  expect(text).toContain('(아직 RESEARCH.md 가 없다)');
});
