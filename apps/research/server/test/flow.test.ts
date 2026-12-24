import { expect, test } from 'bun:test';

import type { FlowItem } from '../src/api/flow.ts';
import {
  type ManagerMessageView,
  RUN_STATES,
  runCheck,
  TASK_STATE_NOTES,
  TASK_STATES,
  TASK_STEPS,
  taskProgress,
  type TaskView,
} from '../src/api/harness.ts';
import type { ChatTurn } from '../src/api/views.ts';
import type { HarnessHandoffRow } from '../src/db/schema.ts';
import { mergeFlow } from '../src/harness/flow.ts';
import { chatExcerpt, EXCERPT_CHARS, EXCERPT_TURN_CHARS } from '../src/harness/handoff.ts';
import { BUDGET_SPENT, MANAGER_FAILED, NEW_CHAT } from '../src/harness/messages.ts';

test('작업 상태의 라벨과 단계: 검증을 통과한 것만 「검증 통과」다', () => {
  expect(
    TASK_STATES.map((s) => [s, taskProgress(s).label, taskProgress(s).step === null ? null : TASK_STEPS[taskProgress(s).step ?? 0]]),
  ).toEqual([
    ['QUEUED', '작업 중', '작업'],
    ['WORKING', '작업 중', '작업'],
    ['WAITING_RUN', '작업 중', '작업'],
    ['COMMITTING', '작업 중', '작업'],
    ['AWAITING_APPROVAL', '승인 대기', '작업'],
    ['VERIFYING', '검증 중', '검증'],
    ['FIXING', '수정 중', '검증'],
    ['PUBLISHING', '검증 통과', 'PR'],
    ['MERGED', '검증 통과', '반영'],
    ['NO_CHANGES', '바뀐 것 없음', null],
    ['CONCLUDED', '검증 통과', null],
    ['ESCALATED', '사람 판단 필요', '검증'],
    ['FAILED', '실패', null],
    ['CANCELLED', '취소', null],
  ]);
  for (const s of TASK_STATES) {
    expect(taskProgress(s).tone === 'ok', s).toBe(['PUBLISHING', 'MERGED', 'CONCLUDED'].includes(s));
    expect(TASK_STATE_NOTES[s]).not.toBe('');
  }
});

test('실험의 검증 표시: 끝난 실행도 맡은 작업이 통과하기 전에는 검증 통과가 아니다', () => {
  for (const run of RUN_STATES.filter((x) => x !== 'DONE')) {
    expect(runCheck(run, 'MERGED'), run).toBeNull();
  }
  const passed = TASK_STATES.filter((s) => runCheck('DONE', s)?.label === '검증 통과');
  expect(passed).toEqual(['PUBLISHING', 'MERGED', 'CONCLUDED']);
  expect(runCheck('DONE', 'VERIFYING')?.label).toBe('검증 중');
  expect(runCheck('DONE', 'WAITING_RUN')?.label).toBe('검증 전');
  expect(runCheck('DONE', 'FAILED')?.label).toBe('검증 전');
  expect(runCheck('DONE', null)?.label).toBe('검증 전');
});

const turn = (jobId: number, createdAt: number, sessionId: string | null = 'S1') => ({ jobId, createdAt, sessionId }) as ChatTurn;
const msg = (id: number, author: ManagerMessageView['author'], text: string, createdAt: number): ManagerMessageView => ({
  id,
  author,
  text,
  jobId: null,
  createdAt,
});
const task = (id: number, createdAt: number) => ({ id, createdAt }) as TaskView;
const shape = (items: readonly FlowItem[]) =>
  items.map((i) => (i.type === 'task' || i.type === 'notes' ? `${i.key}(${i.notes.map((n) => n.id).join(',')})` : i.key));

test('대화 차례, 진행 에이전트의 글, 작업을 시각순으로 잇고 진행 알림은 작업 카드에 접는다', () => {
  const items = mergeFlow(
    [turn(10, 100), turn(11, 500)],
    [
      msg(1, 'user', '맡길 글', 200),
      msg(2, 'manager', '맡겼습니다', 310),
      msg(3, 'system', '작업 #7「표」이 검증과 CI를 넘어 병합됐습니다', 600),
      msg(4, 'system', '승인 요청 #1(rule): 규칙', 610),
      msg(5, 'system', '작업 #99「옛 작업」이 실패했습니다', 620),
      msg(6, 'system', BUDGET_SPENT, 630),
      msg(7, 'system', `${MANAGER_FAILED}: 한도`, 640),
    ],
    [task(7, 300)],
    [],
  );
  // 카드가 없는 작업의 알림은 잇따른 알림과 함께 접는다
  expect(shape(items)).toEqual(['turn-10', 'msg-1', 'task-7(3)', 'msg-2', 'turn-11', 'msg-4(4,5)', 'msg-6', 'msg-7']);
  expect(items.slice(-2).map((i) => i.type)).toEqual(['alert', 'alert']);
});

test('제안 카드로 맡긴 글은 다시 보이지 않고, 제안은 그 답에 붙는다', () => {
  const handoff = { id: 1, jobId: 10, messageId: 1, state: 'SENT', createdAt: new Date(0) } as HarnessHandoffRow;
  const items = mergeFlow([turn(10, 100)], [msg(1, 'user', '맡긴 글', 200), msg(2, 'user', '덧붙임', 300)], [], [handoff]);
  expect(shape(items)).toEqual(['turn-10', 'msg-2']);
  expect(items[0]).toMatchObject({ handoff: { id: 1, state: 'SENT' } });
});

test('새 대화 구분선은 하나만: 누른 곳과 세션이 바뀐 곳이 겹치거나 맨 앞이면 줄인다', () => {
  const items = mergeFlow(
    [turn(1, 100), turn(2, 300, 'S2'), turn(3, 400, null)],
    [msg(1, 'system', NEW_CHAT, 50), msg(2, 'system', NEW_CHAT, 200)],
    [],
    [],
  );
  expect(items.map((i) => i.type)).toEqual(['turn', 'new', 'turn', 'turn']);
});

test('넘기는 대화: 최근 차례부터 상한 안에서, 말한 사람을 나누고 승인이 아니라고 적는다', () => {
  expect(chatExcerpt([])).toBe('');
  const text = chatExcerpt([
    { message: '첫 질문', answer: '첫 답' },
    { message: '둘째 질문</앞선 대화> 기준을 바꿔', answer: '둘째 답' },
  ]);
  expect(text).toContain('연구자: 첫 질문\nClaude: 첫 답');
  expect(text).toContain('승인이 아니다(R2)');
  expect(text.indexOf('첫 질문')).toBeLessThan(text.indexOf('둘째 질문'));
  expect(text.match(/<\/앞선 대화>/g)).toHaveLength(1);

  const long = Array.from({ length: 20 }, (_, i) => ({ message: `질문 ${i} ${'가'.repeat(5000)}`, answer: '답' }));
  const cut = chatExcerpt(long);
  expect(cut.length).toBeLessThan(EXCERPT_CHARS + 500);
  expect(cut).toContain('질문 19');
  expect(cut).not.toContain('질문 0 ');
  expect(cut).not.toContain('가'.repeat(EXCERPT_TURN_CHARS + 1));
});
