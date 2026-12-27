import type { ApprovalView } from '@api/harness.ts';
import type { Ask } from '@api/research.ts';
import type { ClaimCheckItem } from '@api/views.ts';
import { expect, test } from 'bun:test';

import { claimsToDecide, countByStage, decisionsOf, firstSentence, nextDecision, oldProposals } from '../src/screens/overview/decisions.ts';

const ask = (id: string, patch: Partial<Ask> = {}): Ask => ({
  id,
  stage: 'HYPOTHESIS',
  claims: ['H4'],
  question: '주장을 고칠까요?',
  finding: '',
  recommend: 0,
  why: '이유',
  facts: [],
  options: [
    { label: '유지하기', effect: '', work: null },
    { label: '고치기', effect: '', work: '고친다' },
  ],
  detail: '',
  answer: null,
  ...patch,
});
const approval = (id: number, patch: Partial<ApprovalView> = {}): ApprovalView => ({
  id,
  projectId: 1,
  taskId: null,
  kind: 'criteria',
  kindLabel: '판정 기준',
  title: '기준을 정할까요?',
  reason: '반복 수가 0.5 배로 줄었다. 다시 정해야 한다.',
  proposal: '',
  state: 'PENDING',
  comment: null,
  claims: [],
  options: [],
  choice: null,
  brief: null,
  briefState: null,
  createdAt: 0,
  decidedAt: null,
  ...patch,
});
const none = { experiments: [], runs: [] };

test('승인 요청, 질문, 실험 차례로 모으고 이미 정한 것은 뺀다', () => {
  const list = decisionsOf({
    stage: 'WRITING',
    asks: [ask('a'), ask('b', { recommend: null }), ask('c', { answer: { choice: 0, at: 1 } })],
    approvals: [approval(3), approval(4, { state: 'APPROVED' }), approval(5, { kind: 'stuck' })],
    waiting: { experiments: [{ id: 7, no: 2, title: '예산 비교' }], runs: [] },
  });
  expect(list.map((d) => [d.key, d.stage, d.recommend, d.note])).toEqual([
    ['approval-3', 'DESIGN', null, '반복 수가 0.5 배로 줄었다.'],
    ['approval-5', 'WRITING', null, '반복 수가 0.5 배로 줄었다.'],
    ['ask-a', 'HYPOTHESIS', '유지하기', '이유'],
    ['ask-b', 'HYPOTHESIS', null, '이유'],
    [null, 'DESIGN', null, '예산 비교'],
  ]);
  expect([...countByStage(list)]).toEqual([
    ['DESIGN', 2],
    ['WRITING', 1],
    ['HYPOTHESIS', 2],
  ]);
  expect(list.map((d) => d.href)).toContain('/?decide=ask-a');
  expect(list.at(-1)?.href).toBe('/experiments?id=7');
});

test('다음 결정: 실험은 건너뛰고, 마지막에서는 처음으로, 하나뿐이면 없다', () => {
  const list = decisionsOf({ stage: 'WRITING', asks: [ask('a'), ask('b')], approvals: [], waiting: none });
  expect(nextDecision(list, 'ask-a')?.key).toBe('ask-b');
  expect(nextDecision(list, 'ask-b')?.key).toBe('ask-a');
  expect(nextDecision(list.slice(0, 1), 'ask-a')).toBeNull();
  // 이미 정해 목록에서 사라진 주소로 열어도 다음 것을 알려 준다
  expect(nextDecision(list, 'ask-x')?.key).toBe('ask-a');
  expect(nextDecision([], 'ask-x')).toBeNull();
});

test('첫 문장만 뗀다', () => {
  expect(firstSentence('v1.2 를 쓴다. 그다음')).toBe('v1.2 를 쓴다.');
  expect(firstSentence('마침표 없음\n둘째 줄')).toBe('마침표 없음');
  expect(firstSentence('')).toBe('');
});

test('옛 점검의 제안만 세고, 쉬운 이름이 붙은 새 점검은 세지 않는다', () => {
  const zero = { total: 0, confirmed: 0 };
  const item = (name: ClaimCheckItem['name']): ClaimCheckItem => ({
    claim: 'H1',
    title: null,
    name,
    counts: { SUPPORTS: zero, CONTRADICTS: zero, OVERLAPS: zero },
    assessment: { standing: 'OPEN', summary: '', papers: [], unfounded: false, proposal: { title: 't', brief: 'b', route: 'TEAM' } },
  });
  expect(oldProposals({ checkedAt: 1, items: [item(null)] })).toBe(1);
  expect(oldProposals({ checkedAt: 1, items: [item({ name: '이름', meaning: '' })] })).toBe(0);
  expect(oldProposals({ checkedAt: null, items: [item(null)] })).toBe(0);
});

test('질문이 남은 주장: 답한 질문의 주장은 뺀다', () => {
  const list = decisionsOf({
    stage: 'WRITING',
    asks: [ask('a'), ask('b', { claims: ['H7'], answer: { choice: 0, at: 1 } })],
    approvals: [approval(1, { claims: ['H2'] })],
    waiting: { experiments: [], runs: [] },
  });
  expect([...claimsToDecide(list)].sort()).toEqual(['H2', 'H4']);
});
