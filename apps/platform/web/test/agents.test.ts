import type { TeamBook } from '@forgestead/agent-core/api/teams.ts';
import { BUILTIN_AGENTS, STARTER_TEAMS } from '@forgestead/agent-core/team/builtin.ts';
import { parseBook } from '@forgestead/agent-core/team/parse.ts';
import { expect, test } from 'bun:test';

import {
  agentOf,
  blankAgent,
  blankTeam,
  brain,
  copyOf,
  editAgent,
  findAgents,
  join,
  leave,
  makeLead,
  missingStarters,
  moveTeam,
  putAgent,
  putTeam,
  removeAgent,
  removeTeam,
  restoreStarters,
  shift,
  styleSay,
  teamLine,
  tidyTeams,
  verified,
} from '../src/lib/agents.ts';
import { placeTeams, seats, TEAM_W, teamHeight } from '../src/lib/team-layout.ts';

const start: TeamBook = { agents: [], teams: STARTER_TEAMS };
const team = (b: TeamBook, id: string) => b.teams.find((t) => t.id === id)!;
/** 서버가 그대로 받아야 한다. */
const ok = (b: TeamBook): TeamBook => {
  expect(parseBook(b)).toEqual(b);
  return b;
};

test('빈 팀에 처음 놓은 에이전트는 리더가 되고, 검증 에이전트는 팀원이 된다', () => {
  const fresh = { ...blankTeam(), name: '새 팀' };
  const made = { id: fresh.id, book: ok(putTeam(start, fresh)) };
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
  const copy = copyOf({ ...dev, name: '가'.repeat(30) });
  const made = { id: copy.id, book: ok(putAgent(start, copy)) };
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
  expect([teamLine(start, team(start, 'base-web')), teamLine(start, team(start, 'base-quick'))]).toEqual([
    '필요한 사람만, 꼼꼼하게',
    '필요한 사람만, 빠르게, 검증 없음',
  ]);
  expect(styleSay(style)).toBe(
    '꼭 필요한 팀원에게만 맡기고 하나하나 꼼꼼하게 확인합니다. 중요한 결정만 물어보고, 핵심을 요약해 보고합니다.',
  );
  expect([verified(start, team(start, 'base-web')), verified(start, team(start, 'base-quick'))]).toEqual([true, false]);
  expect(findAgents(BUILTIN_AGENTS, 'dba').map((a) => a.id)).toEqual(['base-dba']);
  expect(findAgents(BUILTIN_AGENTS, '검증').length).toBeGreaterThan(1);
});

test('창에서 고친 것을 저장한다: 있으면 바꾸고 없으면 더하며, 그사이 삭제된 에이전트는 팀에서 뺀다', () => {
  const mine = { ...blankAgent(), name: 'API 지킴이' };
  const made = ok(putAgent(start, mine));
  expect(ok(putAgent(made, { ...mine, name: '새 이름' })).agents).toEqual([{ ...mine, name: '새 이름' }]);
  const draft = { ...team(made, 'base-quick'), lead: mine.id, members: ['base-dev'] };
  expect(team(ok(putTeam(made, draft)), 'base-quick')).toEqual(draft);
  expect(team(ok(putTeam(start, draft)), 'base-quick')).toMatchObject({ lead: 'base-dev', members: [] });
});

test('다른 팀으로 끌면 옮기고, 팀을 옮기면 나머지는 보이던 자리에 둔다', () => {
  const moved = ok(shift(start, 'base-web', 'base-quick', 'base-dba'));
  expect(team(moved, 'base-web').members).not.toContain('base-dba');
  expect(team(moved, 'base-quick').members).toEqual(['base-dba']);

  const shown = placeTeams(start.teams, 1400);
  const put = ok(moveTeam(start, 'base-web', { x: 700, y: 900 }, shown));
  expect(team(put, 'base-web').at).toEqual({ x: 700, y: 900 });
  expect(team(put, 'base-basic').at).toEqual(shown.get('base-basic')!);
  expect(placeTeams(put.teams, 1400).get('base-web')).toEqual({ x: 700, y: 900 });
  expect(tidyTeams(put)).toEqual(start);
});

test.each([360, 800, 1000, 1364, 1900])('저절로 놓은 팀은 겹치지 않고 %dpx 안에 든다', (width) => {
  const big = { id: 'big', at: null, members: Array.from({ length: 12 }, (_, i) => String(i)) };
  const fixed = { id: 'fixed', at: { x: 500, y: 100 }, members: [] };
  const teams = [big, fixed, ...start.teams];
  const spots = placeTeams(teams, width);
  const boxes = teams.map((t) => ({ ...spots.get(t.id)!, h: teamHeight(t.members.length), auto: t.at === null }));
  for (const [i, a] of boxes.entries()) {
    expect(!a.auto || width < TEAM_W || a.x + TEAM_W <= width).toBe(true);
    for (const b of boxes.slice(i + 1)) {
      expect(Math.abs(a.x - b.x) >= 390 || a.y + a.h - 16 <= b.y || b.y + b.h - 16 <= a.y).toBe(true);
    }
  }
});

test('팀원의 자리는 서로 떨어져 있고 팀의 높이 안에 든다', () => {
  for (let n = 1; n <= 20; n++) {
    const at = seats(n);
    expect(at).toHaveLength(n);
    for (const [i, a] of at.entries()) {
      expect(a.y + 45).toBeLessThanOrEqual(teamHeight(n));
      for (const b of at.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(54);
      }
    }
  }
});
