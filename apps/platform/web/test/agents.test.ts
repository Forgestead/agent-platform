import type { TeamBook } from '@forgestead/agent-core/api/teams.ts';
import { BUILTIN_AGENTS, STARTER_TEAMS } from '@forgestead/agent-core/team/builtin.ts';
import { parseBook } from '@forgestead/agent-core/team/parse.ts';
import { expect, test } from 'bun:test';

import {
  addZone,
  agentOf,
  blankAgent,
  blankTeam,
  brain,
  copyOf,
  copyTeam,
  editAgent,
  editZone,
  findAgents,
  join,
  leave,
  makeLead,
  missingStarters,
  putAgent,
  putTeam,
  removeAgent,
  removeTeam,
  removeZone,
  restoreStarters,
  saveTeam,
  shift,
  styleSay,
  teamLine,
  tidyTeams,
  verified,
} from '../src/lib/agents.ts';
import { type Box, dropTeam, layout, moveZone, seats, TEAM_SIZE, teamHeight } from '../src/lib/team-layout.ts';

const start: TeamBook = { agents: [], teams: STARTER_TEAMS, zones: [] };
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

/** 팀끼리, 구역끼리, 구역과 그 밖의 팀이 겹치지 않고 구역은 제 팀을 담는다. */
const tidy = (b: TeamBook): TeamBook => {
  const { teams, zones } = layout(ok(b));
  const apart = (x: Box, y: Box): boolean => x.x + x.w <= y.x || y.x + y.w <= x.x || x.y + x.h <= y.y || y.y + y.h <= x.y;
  const all = [
    ...b.teams.map((t) => ({ id: t.id, zone: t.zone, box: teams.get(t.id)! })),
    ...b.zones.map((z) => ({ id: z.id, zone: null, box: zones.get(z.id)! })),
  ];
  for (const [i, x] of all.entries()) {
    for (const y of all.slice(i + 1)) {
      const held = x.zone === y.id ? [y.box, x.box] : y.zone === x.id ? [x.box, y.box] : null;
      if (held === null) {
        expect([x.id, y.id, apart(x.box, y.box)]).toEqual([x.id, y.id, true]);
      } else {
        const [out, inn] = held as [Box, Box];
        expect(inn.x > out.x && inn.y > out.y && inn.x + inn.w < out.x + out.w && inn.y + inn.h < out.y + out.h).toBe(true);
      }
    }
  }
  return b;
};
const far = { x: 3000, y: -2000 };

test('다른 팀으로 끌면 옮기고, 팀을 옮기면 나머지는 보이던 자리에 둔다', () => {
  const moved = ok(shift(start, 'base-web', 'base-quick', 'base-dba'));
  expect(team(moved, 'base-web').members).not.toContain('base-dba');
  expect(team(moved, 'base-quick').members).toEqual(['base-dba']);

  const shown = layout(tidy(start)).teams;
  const put = tidy(dropTeam(start, 'base-web', far, null));
  expect(team(put, 'base-web').at).toEqual(far);
  for (const t of put.teams.filter((x) => x.id !== 'base-web')) {
    expect(t.at).toEqual({ x: shown.get(t.id)!.x, y: shown.get(t.id)!.y });
  }
  // 다른 팀 위에 놓으면 가까운 빈자리로 비킨다
  tidy(dropTeam(start, 'base-web', { ...team(put, 'base-movie').at! }, null));
  expect(layout(tidy(tidyTeams(put)))).toEqual(layout(start));
});

test('구역: 팀을 넣고, 안의 팀과 함께 옮기고, 삭제하면 팀은 그 자리에 남는다', () => {
  const { book, id } = addZone(start, { x: 200, y: 200 });
  tidy(book);
  const at = layout(book).zones.get(id)!;
  let b = tidy(dropTeam(book, 'base-web', { x: at.x + 30, y: at.y + 20 }, id));
  b = tidy(dropTeam(b, 'base-paper', { x: at.x + 380, y: at.y + 20 }, id));
  expect(b.teams.filter((t) => t.zone === id).map((t) => t.id)).toEqual(['base-web', 'base-paper']);

  const before = layout(b);
  const moved = tidy(moveZone(b, id, { x: -700, y: 150 }));
  for (const t of ['base-web', 'base-paper']) {
    const was = before.teams.get(t)!;
    expect(layout(moved).teams.get(t)).toEqual({ ...was, x: was.x - 700, y: was.y + 150 });
  }
  const left = ok(removeZone(moved, id));
  expect([left.zones, left.teams.some((t) => t.zone !== null)]).toEqual([[], false]);
  expect(layout(left).teams).toEqual(layout(moved).teams);

  // 구역 밖으로 끌면 구역이 줄고, 구역에 걸치게 놓아도 겹치지 않는다
  const edge = layout(b).zones.get(id)!;
  expect(team(tidy(dropTeam(b, 'base-paper', { x: edge.x + edge.w - 40, y: edge.y }, null)), 'base-paper').zone).toBeNull();
  tidy(tidyTeams(b));
  expect(ok(editZone(b, id, { name: '논문', tone: 'write' })).zones).toMatchObject([{ name: '논문', tone: 'write' }]);
});

test('창에서 저장한 팀은 고른 구역이나 보던 곳의 빈자리에 놓인다', () => {
  const { book, id } = addZone(start, far);
  const near = { x: 0, y: 0 };
  const inside = tidy(saveTeam(book, { ...team(book, 'base-web'), zone: id }, near));
  const copied = tidy(saveTeam(inside, copyTeam(team(inside, 'base-web')), near));
  expect(copied.teams.filter((t) => t.zone === id).map((t) => t.name)).toEqual(['웹 개발팀', '웹 개발팀 사본']);
  // 같은 구역이면 자리를 그대로 두고, 그사이 삭제된 구역이면 밖에 둔다
  expect(team(saveTeam(inside, { ...team(inside, 'base-web'), name: '새 이름' }, near), 'base-web').at).toEqual(
    team(inside, 'base-web').at,
  );
  expect(team(tidy(saveTeam(start, { ...blankTeam(), id: 'new', name: '새 팀', zone: 'gone' }, near)), 'new').zone).toBeNull();
  tidy(restoreStarters(removeTeam(inside, 'base-movie')));
});

test('팀이 많아도 겹치지 않게 정렬한다', () => {
  const zones = ['a', 'b', 'c'].map((id) => ({ id, name: id, tone: 'dev' as const, at: null }));
  const teams = Array.from({ length: 24 }, (_, i) => ({
    ...team(start, 'base-web'),
    id: `t${i}`,
    members: BUILTIN_AGENTS.slice(1, 2 + (i % 11)).map((a) => a.id),
    zone: ['a', 'b', null][i % 3]!,
  }));
  tidy(tidyTeams({ agents: [], teams, zones }));
  expect(TEAM_SIZE.h).toBe(teamHeight(7));
});

test('팀원의 자리는 서로 떨어져 있고 팀의 높이 안에 든다', () => {
  for (let n = 1; n <= 20; n++) {
    const at = seats(n);
    expect(at).toHaveLength(n);
    for (const [i, a] of at.entries()) {
      expect(a.y + 38).toBeLessThanOrEqual(teamHeight(n));
      for (const b of at.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(50);
      }
    }
  }
});
