import type { IssueSessionView } from '@api/agent.ts';
import type { PlanRow } from '@api/plan.ts';
import { describe, expect, test } from 'bun:test';

import { buildTasks, projectChips } from '../src/screens/agent/view-tasks.ts';

const AT = '2026-12-29T00:00:00.000Z';

const session = (id: number, state: string, more: Partial<IssueSessionView> = {}): IssueSessionView =>
  ({
    id,
    projectPath: 'acme/shop',
    issueNumber: id + 20,
    issueTitle: `이슈 ${id}`,
    state,
    active: !['DONE', 'FAILED', 'ABORTED'].includes(state),
    pending: false,
    updatedAt: AT,
    ...more,
  }) as IssueSessionView;

const plan = (id: number, state: PlanRow['state'], more: Partial<PlanRow> = {}): PlanRow => ({
  id,
  project: 'acme/shop',
  title: `계획 ${id}`,
  state,
  note: null,
  held: false,
  waiting: null,
  finished: 0,
  total: 3,
  current: null,
  currentSession: null,
  sessionIds: [],
  updatedAt: AT,
  ...more,
});

const ov = (sessions: IssueSessionView[], busyIds: number[] = []) => ({ sessions, busyIds });

describe('작업 목록', () => {
  test('확인할 일, 진행 중, 끝난 작업 순서. 답을 받아 도는 세션은 진행 중', () => {
    const got = buildTasks(ov([session(1, 'DONE'), session(2, 'FIXING'), session(3, 'DESIGN_WAIT'), session(4, 'DESIGN_WAIT')], [4]), []);
    expect(got.map((t) => [t.key, t.group])).toEqual([
      ['s3', 'ask'],
      ['s2', 'run'],
      ['s4', 'run'],
      ['s1', 'done'],
    ]);
    expect(got[0]).toMatchObject({ kind: 'GitHub 이슈 #23', open: { kind: 'session', id: 3 } });
  });

  test('계획의 이슈는 계획 하나로 묶고, 지금 이슈의 상태를 보인다', () => {
    const p = plan(1, 'RUNNING', { finished: 1, currentSession: { id: 2, state: 'REVIEW_WAIT' }, sessionIds: [1, 2] });
    const got = buildTasks(ov([session(1, 'DONE'), session(2, 'REVIEW_WAIT'), session(3, 'FIXING')]), [p]);
    expect(got.map((t) => t.key)).toEqual(['p1', 's3']);
    expect(got[0]).toMatchObject({ group: 'ask', progress: '이슈 2/3', open: { kind: 'session', id: 2 } });
  });

  test('승인, 실패, 스스로 멈춘 계획, 병합 대기는 확인할 일이고 계획을 연다. 사용자가 멈춘 계획은 진행 중', () => {
    const got = buildTasks(ov([]), [
      plan(1, 'REVIEW'),
      plan(2, 'PAUSED', { note: '이슈 실패', currentSession: { id: 9, state: 'FAILED' } }),
      plan(3, 'RUNNING', { note: 'PR 병합을 기다립니다.', currentSession: { id: 8, state: 'DONE' } }),
      plan(4, 'PAUSED', { held: true }),
      plan(5, 'CLOSED'),
    ]);
    expect(got.map((t) => [t.key, t.group, t.open.kind])).toEqual([
      ['p1', 'ask', 'plan'],
      ['p2', 'ask', 'plan'],
      ['p3', 'ask', 'plan'],
      ['p4', 'run', 'plan'],
      ['p5', 'done', 'plan'],
    ]);
    expect(got[2]!.badge[1]).toBe('병합 대기');
  });

  test('닫은 계획의 이슈가 아직 진행 중이면 따로 보인다', () => {
    const got = buildTasks(ov([session(1, 'DONE'), session(2, 'FIXING')]), [plan(1, 'CLOSED', { sessionIds: [1, 2] })]);
    expect(got.map((t) => t.key)).toEqual(['s2', 'p1']);
  });
});

describe('프로젝트 줄', () => {
  const tasks = buildTasks(
    ov([session(1, 'FIXING'), session(2, 'DESIGN_WAIT', { projectPath: 'acme/api' }), session(3, 'DONE', { projectPath: 'old/repo' })]),
    [],
  );

  test('전체가 맨 앞, 확인할 일이 있는 것, 진행 중인 것 순서', () => {
    const got = projectChips(['acme/web', 'acme/shop', 'acme/api'], tasks, 'acme/shop');
    expect(got.value).toBe('acme/shop');
    expect(got.chips.map((c) => [c.name, c.ask, c.run])).toEqual([
      ['전체', 1, 1],
      ['api', 1, 0],
      ['shop', 0, 1],
      ['web', 0, 0],
      ['repo', 0, 0],
    ]);
  });

  test('프로젝트가 하나면 줄을 두지 않고, 없어진 프로젝트를 골라 두었으면 전체', () => {
    expect(projectChips(['acme/shop'], [], 'acme/shop')).toEqual({ value: '', chips: [] });
    expect(projectChips(['a/b', 'c/d'], [], 'x/y').value).toBe('');
  });

  test('이름이 같은 저장소는 소유자까지 적는다', () => {
    expect(projectChips(['a/shop', 'b/shop'], [], '').chips.map((c) => c.name)).toEqual(['전체', 'a/shop', 'b/shop']);
  });
});
