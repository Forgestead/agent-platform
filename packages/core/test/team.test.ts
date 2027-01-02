import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { type AgentSpec, DEFAULT_STYLE, isBuiltin, type TeamBook, type TeamSpec, type ZoneSpec } from '../src/api/teams.ts';
import { BUILTIN_AGENTS, STARTER_TEAMS } from '../src/team/builtin.ts';
import { readTeams, teamsFile, writeTeams } from '../src/team/file.ts';
import { parseBook, salvageBook } from '../src/team/parse.ts';

const root = mkdtempSync(join(tmpdir(), 'team-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const own: AgentSpec = { ...BUILTIN_AGENTS[2]!, id: 'my-spring', name: 'Spring 개발자', model: null, effort: null };
const mine: TeamSpec = {
  id: 'my-team',
  name: '우리 팀',
  lead: 'my-spring',
  members: ['base-tester'],
  style: DEFAULT_STYLE,
  note: '',
  at: { x: -40, y: 0 },
  zone: 'paper',
};
const zone: ZoneSpec = { id: 'paper', name: '논문 준비', tone: 'analyze', at: { x: -66, y: -26 } };
const book: TeamBook = { agents: [own], teams: [mine], zones: [zone] };

test('기본 에이전트와 처음 넣는 팀은 스스로의 점검을 지난다', () => {
  expect(BUILTIN_AGENTS.every((a) => isBuiltin(a.id))).toBe(true);
  expect(salvageBook({ agents: BUILTIN_AGENTS, teams: STARTER_TEAMS }, expect.unreachable, true)).toEqual({
    agents: BUILTIN_AGENTS,
    teams: STARTER_TEAMS,
    zones: [],
  });
  expect(parseBook({ agents: [], teams: STARTER_TEAMS }).teams).toEqual(STARTER_TEAMS);
});

describe('저장 요청', () => {
  test('맞는 것은 그대로, 모르는 칸은 버린다', () => {
    expect(parseBook({ agents: [{ ...own, later: 1 }], teams: [mine], zones: [{ ...zone, later: 1 }] })).toEqual(book);
  });

  test.each([
    ['기본 에이전트 수정', { agents: [{ ...own, id: 'base-dev' }], teams: [] }],
    ['없는 에이전트를 가리키는 팀', { agents: [], teams: [mine], zones: [zone] }],
    ['없는 구역을 가리키는 팀', { agents: [own], teams: [mine], zones: [] }],
    ['모르는 색의 구역', { agents: [], teams: [], zones: [{ ...zone, tone: 'red' }] }],
    ['검증 에이전트가 리더', { agents: [], teams: [{ ...mine, lead: 'base-verify', members: [], zone: null }] }],
    ['같은 ID', { agents: [own, own], teams: [] }],
    ['빈 이름', { agents: [{ ...own, name: ' ' }], teams: [] }],
    ['모르는 모델', { agents: [{ ...own, model: 'gpt' }], teams: [] }],
    ['경로가 든 스킬', { agents: [{ ...own, skills: ['../x'] }], teams: [] }],
    ['모르는 아이콘', { agents: [{ ...own, look: { icon: '<svg>', light: 'dawn' } }], teams: [] }],
    ['화면 밖의 자리', { agents: [own], teams: [{ ...mine, at: { x: -20_001, y: 0 }, zone: null }] }],
    ['목록이 아님', { agents: {}, teams: [] }],
    ['빈 요청', null],
  ])('거절: %s', (_, raw) => {
    expect(() => parseBook(raw)).toThrow();
  });
});

test('모습, 자리, 구역이 없던 때의 파일: 분야의 아이콘을 쓰고 자리는 화면이 정한다', () => {
  const { look: _look, ...agent } = own;
  const { at: _at, zone: _zone, ...team } = mine;
  expect(salvageBook({ agents: [agent], teams: [team] }, expect.unreachable)).toEqual({
    agents: [{ ...own, look: { icon: 'code', light: 'dawn' } }],
    teams: [{ ...mine, at: null, zone: null }],
    zones: [],
  });
});

test('저장된 파일은 읽을 수 있는 것만 살리고, 사라진 에이전트와 구역은 팀에서 뺀다', () => {
  const lost: string[] = [];
  const raw = { agents: [own, { id: 'broken' }], teams: [{ ...mine, lead: 'gone', members: ['gone', 'my-spring', 'base-tester'] }, 3] };
  expect(salvageBook(raw, (why) => lost.push(why))).toEqual({
    agents: [own],
    teams: [{ ...mine, lead: null, members: ['my-spring', 'base-tester'], zone: null }],
    zones: [],
  });
  expect(lost).toHaveLength(2);
  expect(salvageBook('x', () => {})).toEqual({ agents: [], teams: [], zones: [] });
});

test('플랫폼에 전달하는 파일: 기본 에이전트까지 적고 구역은 빼며, 읽지 못하면 null', async () => {
  const dir = join(root, 'run');
  expect(await writeTeams(dir, book)).toBe(false);
  expect(readTeams(dir)).toBeNull();
  mkdirSync(dir, { mode: 0o700 });
  expect(await writeTeams(dir, book)).toBe(true);
  expect(readTeams(dir)).toEqual({ agents: [...BUILTIN_AGENTS, own], teams: [{ ...mine, zone: null }], zones: [] });
  writeFileSync(teamsFile(dir), '{');
  expect(readTeams(dir)).toBeNull();
});
