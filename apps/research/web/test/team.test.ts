import { type RunView, taskProgress, type TaskState, type TaskView } from '@api/harness.ts';
import type { ExperimentView } from '@api/views.ts';
import { expect, test } from 'bun:test';

import { checkNote, experimentRows, runBadge } from '../src/screens/experiments/rows.ts';
import { shownTasks, taskNote } from '../src/screens/overview/TasksCard.tsx';
import { stepStates } from '../src/ui/team.tsx';

const task = (id: number, state: TaskState, updatedAt = id): TaskView =>
  ({ id, state, updatedAt, note: '설명', iteration: 2, ...taskProgress(state) }) as unknown as TaskView;
const run = (id: number, extra: Partial<RunView> = {}): RunView =>
  ({
    id,
    taskId: null,
    state: 'DONE',
    stateLabel: '완료',
    check: null,
    startedAt: id,
    done: 26,
    total: 40,
    wait: null,
    ...extra,
  }) as RunView;
const exp = (id: number, startedAt: number | null, createdAt = 0): ExperimentView => ({ id, startedAt, createdAt }) as ExperimentView;

const bar = (state: TaskState) => {
  const p = taskProgress(state);
  return p.step === null ? null : stepStates(p.step, p.tone);
};

test('단계 막대: 지난 단계는 끝남, 서 있는 단계는 진행 중이거나 사람을 기다림', () => {
  expect(bar('WORKING')).toEqual(['now', 'todo', 'todo', 'todo']);
  expect(bar('AWAITING_APPROVAL')).toEqual(['wait', 'todo', 'todo', 'todo']);
  expect(bar('VERIFYING')).toEqual(['done', 'now', 'todo', 'todo']);
  expect(bar('ESCALATED')).toEqual(['done', 'wait', 'todo', 'todo']);
  // 검증을 통과했어도 병합 전에는 PR 단계에 서 있다
  expect(bar('PUBLISHING')).toEqual(['done', 'done', 'now', 'todo']);
  expect(bar('MERGED')).toEqual(['done', 'done', 'done', 'done']);
  expect(bar('FAILED')).toBeNull();
});

test('작업: 진행 중인 것은 모두 앞에, 끝난 것은 최근 3개만', () => {
  const tasks = [
    task(9, 'WORKING'),
    task(8, 'MERGED', 1),
    task(7, 'FAILED', 9),
    task(6, 'MERGED', 5),
    task(5, 'CANCELLED', 7),
    task(4, 'VERIFYING'),
  ];
  const { list, hidden } = shownTasks(tasks, false);
  expect(list.map((t) => t.id)).toEqual([9, 4, 7, 5, 6]);
  expect(hidden).toBe(1);
  expect(shownTasks(tasks, true)).toMatchObject({ hidden: 0 });
});

test('실험 목록: 승인을 기다리는 계획이 맨 앞, 나머지는 최근 순', () => {
  const plan = { ...exp(1, null, 1), status: 'PLANNED' } as ExperimentView;
  expect(experimentRows([exp(2, 5), plan], [run(9)], 'all').map((r) => r.key)).toEqual(['e1', 'r9', 'e2']);
});

test('작업 설명: 도는 실험이 있으면 그 진행, 고치는 중이면 몇 번째인지', () => {
  expect(taskNote(task(3, 'WAITING_RUN'), [run(1, { taskId: 3, state: 'RUNNING' })])).toBe('실험 40회 중 26회 완료');
  expect(taskNote(task(3, 'WAITING_RUN'), [run(1, { taskId: 4, state: 'RUNNING' })])).toBe('설명');
  expect(taskNote(task(3, 'FIXING'), [])).toStartWith('설명 (수정 2/');
});

test('실험 목록: 직접 실행과 에이전트를 최근 것부터 섞고, 고르면 한쪽만', () => {
  const exps = [exp(1, 10), exp(2, null, 30)];
  const runs = [run(5, { startedAt: 20 })];
  expect(experimentRows(exps, runs, 'all').map((r) => r.key)).toEqual(['e2', 'r5', 'e1']);
  expect(experimentRows(exps, runs, 'mine').map((r) => r.key)).toEqual(['e2', 'e1']);
  expect(experimentRows(exps, runs, 'team').map((r) => r.key)).toEqual(['r5']);
});

test('에이전트 실험: 끝난 실행은 「완료」가 아니라 검증 표시를 보인다', () => {
  const verified = { label: '검증 통과', tone: 'ok' } as const;
  const before = { label: '검증 전', tone: 'plain' } as const;
  expect(runBadge(run(1, { check: before }))).toEqual(before);
  expect(runBadge(run(1, { state: 'RUNNING', stateLabel: '실행 중' }))).toEqual({ label: '실행 중', tone: 'busy' });
  expect(runBadge(run(1, { state: 'STARTING', wait: { kind: 'offline', text: '' } })).label).toBe('서버 연결 대기');
  expect(runBadge(run(1, { state: 'FAILED', stateLabel: '실패' })).tone).toBe('bad');
  expect(checkNote(verified)).toContain('통과한 결과');
  expect(checkNote(before)).toContain('검증을 거치지 않은');
  expect(checkNote(null)).toBeNull();
});
