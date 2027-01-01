import type { TeamBook } from '@forgestead/agent-core/api/teams.ts';
import { BUILTIN_AGENTS, STARTER_TEAMS } from '@forgestead/agent-core/team/builtin.ts';
import { parseBook } from '@forgestead/agent-core/team/parse.ts';
import { expect, test } from 'bun:test';

import {
  addAgent,
  addTeam,
  agentOf,
  brain,
  editAgent,
  findAgents,
  join,
  leave,
  makeLead,
  missingStarters,
  removeAgent,
  removeTeam,
  restoreStarters,
  styleLine,
  styleSay,
  verified,
} from '../src/lib/agents.ts';

const start: TeamBook = { agents: [], teams: STARTER_TEAMS };
const team = (b: TeamBook, id: string) => b.teams.find((t) => t.id === id)!;
/** 서버가 그대로 받아야 한다. */
const ok = (b: TeamBook): TeamBook => {
  expect(parseBook(b)).toEqual(b);
  return b;
};

test('빈 팀에 처음 놓은 에이전트는 리더가 되고, 검증 에이전트는 팀원이 된다', () => {
  const made = addTeam(start);
  const checked = ok(join(made.book, made.id, 'base-verify'));
  expect(team(checked, made.id)).toMatchObject({ lead: null, members: ['base-verify'] });
  const led = ok(join(checked, made.id, 'base-dev'));
  expect(team(led, made.id)).toMatchObject({ lead: 'base-dev', members: ['base-verify'] });
  expect(join(led, made.id, 'base-dev')).toEqual(led);
  // 리더를 빼면 검증 에이전트가 잇지 않는다
  expect(team(ok(leave(led, made.id, 'base-dev')), made.id)).toMatchObject({ lead: null, members: ['base-verify'] });
});

test('리더를 바꾸면 앞의 리더는 팀원으로 남고, 빼면 팀원이 잇는다', () => {
  const swapped = ok(makeLead(start, 'base-basic', 'base-dev'));
  expect(team(swapped, 'base-basic')).toMatchObject({ lead: 'base-dev', members: ['base-design', 'base-tester'] });
  expect(team(makeLead(start, 'base-basic', 'base-tester'), 'base-basic')).toEqual(team(start, 'base-basic'));
  expect(team(ok(leave(swapped, 'base-basic', 'base-dev')), 'base-basic')).toMatchObject({ lead: 'base-design', members: ['base-tester'] });
});

test('복제한 에이전트만 수정하고, 삭제하면 팀에서도 빠진다', () => {
  const dev = agentOf(start, 'base-dev')!;
  const made = addAgent(start, { ...dev, name: '가'.repeat(30) });
  const copy = agentOf(ok(made.book), made.id)!;
  expect(copy).toEqual({ ...dev, id: made.id, name: `${'가'.repeat(27)} 사본` });
  expect(editAgent(made.book, 'base-dev', { name: '바뀜' })).toEqual(made.book);

  const led = makeLead(made.book, 'base-quick', made.id);
  const judge = ok(editAgent(led, made.id, { field: 'verify' }));
  expect(team(judge, 'base-quick')).toMatchObject({ lead: 'base-dev', members: [made.id] });
  expect(team(ok(removeAgent(led, made.id)), 'base-quick')).toEqual(team(start, 'base-quick'));
});

test('삭제한 기본 팀은 다시 추가할 수 있고, 수정한 팀은 그대로 둔다', () => {
  const less = removeTeam(makeLead(start, 'base-basic', 'base-dev'), 'base-web');
  expect(missingStarters(less).map((t) => t.id)).toEqual(['base-web']);
  const back = ok(restoreStarters(less));
  expect(missingStarters(back)).toEqual([]);
  expect(team(back, 'base-basic').lead).toBe('base-dev');
});

test('화면의 글: 모델과 추론 수준, 리더의 성격, 검증 여부, 찾기', () => {
  const dev = agentOf(start, 'base-dev')!;
  expect([
    brain(dev),
    brain({ ...dev, model: null }),
    brain({ ...dev, model: null, effort: null }),
    brain({ ...dev, effort: null }),
  ]).toEqual(['sonnet 보통', '자동 보통', '자동', 'sonnet']);
  const { style } = team(start, 'base-web');
  expect(styleLine(style)).toBe('필요한 사람만, 꼼꼼하게, 요약해서 보고');
  expect(styleSay(style)).toBe(
    '꼭 필요한 팀원에게만 맡기고 하나하나 꼼꼼하게 확인합니다. 중요한 결정만 물어보고, 핵심을 요약해 보고합니다.',
  );
  expect([verified(start, team(start, 'base-web')), verified(start, team(start, 'base-quick'))]).toEqual([true, false]);
  expect(findAgents(BUILTIN_AGENTS, 'dba').map((a) => a.id)).toEqual(['base-dba']);
  expect(findAgents(BUILTIN_AGENTS, '검증').length).toBeGreaterThan(1);
});
