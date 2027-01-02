import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_STYLE } from '@forgestead/agent-core/api/teams.ts';
import { BUILTIN_AGENTS, STARTER_TEAMS } from '@forgestead/agent-core/team/builtin.ts';
import { readTeams } from '@forgestead/agent-core/team/file.ts';
import { HARNESS_PATH } from '@forgestead/contract/harness.ts';
import { MANIFEST_PATH } from '@forgestead/contract/manifest.ts';
import { afterEach, expect, test } from 'bun:test';

import { AgentStore } from '../src/agents/agent-store.ts';
import type { AgentsView, HarnessView } from '../src/api/agents.ts';
import { rig } from './support/rig.ts';

let made: ReturnType<typeof rig> | null = null;
afterEach(async () => {
  await made?.close();
  made = null;
});
const make = (...args: Parameters<typeof rig>) => (made = rig(...args));

const team = { id: 'my-team', name: '우리 팀', lead: 'base-dev', members: [], style: DEFAULT_STYLE, note: '', at: null, zone: null };
const zone = { id: 'paper', name: '논문 준비', tone: 'analyze', at: null } as const;
const body = (v: unknown): RequestInit => ({ method: 'PUT', body: JSON.stringify(v) });

test('처음에는 기본 팀이 있고, 저장하면 다시 띄워도 남고 플랫폼이 읽는 파일에도 적힌다', async () => {
  const r = make();
  await r.agents.open();
  const first = (await (await r.call('/api/agents')).json()) as AgentsView;
  expect(first).toEqual({ rev: 0, agents: [], teams: STARTER_TEAMS, zones: [] });
  expect(readTeams(r.runDir)).toEqual({ agents: BUILTIN_AGENTS, teams: STARTER_TEAMS, zones: [] });

  const saved = await r.post('/api/agents', body({ rev: 0, agents: [], teams: [{ ...team, zone: 'paper' }], zones: [zone] }));
  expect(await saved.json()).toEqual({ rev: 1, agents: [], teams: [{ ...team, zone: 'paper' }], zones: [zone] });
  await r.agents.flush();
  expect(new AgentStore(r.home, r.runDir).view()).toEqual({ rev: 1, agents: [], teams: [{ ...team, zone: 'paper' }], zones: [zone] });
  expect(readTeams(r.runDir)?.teams).toEqual([team]);
});

test('다른 창에서 바뀐 것을 덮어쓰지 않고, 화면이 아닌 곳의 요청과 틀린 값은 거절한다', async () => {
  const r = make();
  const next = { rev: 0, agents: [], teams: [team] };
  expect((await r.call('/api/agents', body(next))).status).toBe(403);
  expect((await r.post('/api/agents', body({ ...next, teams: [{ ...team, lead: 'gone' }] }))).status).toBe(400);
  expect((await r.post('/api/agents', { method: 'PUT', body: '{' })).status).toBe(400);
  expect((await r.post('/api/agents', body(next))).status).toBe(200);
  expect((await r.post('/api/agents', body({ ...next, teams: [] }))).status).toBe(409);
  expect(r.agents.view().teams).toEqual([team]);
});

test('저장된 파일의 한 항목이 깨져도 나머지는 남는다', () => {
  const r = make();
  writeFileSync(join(r.home, 'agents.json'), JSON.stringify({ rev: 4, agents: [{ id: 'x' }], teams: [team] }));
  expect(new AgentStore(r.home, r.runDir).view()).toEqual({ rev: 4, agents: [], teams: [team], zones: [] });
});

test('스킬과 MCP 는 목록을 가졌다고 알린 플랫폼에서만 읽는다', async () => {
  const skill = { id: 'regression-test', description: '재현 테스트', enabled: true };
  const manifest = {
    contract: 1,
    id: 'dev',
    name: 'Dev Agent',
    label: '개발',
    version: '1.0.0',
    icon: 'M1 1h1',
    home: '/home',
    phone: { block: [], allow: [] },
  };
  let has = true;
  const asked: string[] = [];
  const r = make({
    read: (_port, path) => {
      asked.push(path);
      return Promise.resolve(
        path === MANIFEST_PATH ? { ...manifest, ...(has ? { harness: true } : {}) } : { contract: 1, skills: [skill], mcp: [] },
      );
    },
  });
  const view = async () => (await (await r.call('/api/harness')).json()) as HarnessView;
  expect(await view()).toEqual({ ready: false, skills: [], mcp: [] });
  await r.supervisor.open();
  await r.until('dev', 'running');
  expect(await view()).toEqual({ ready: true, skills: [skill], mcp: [] });
  expect(asked).toContain(HARNESS_PATH);

  await made!.close();
  has = false;
  asked.length = 0;
  const old = make({ read: (_port, path) => (asked.push(path), Promise.resolve(manifest)) });
  await old.supervisor.open();
  await old.until('dev', 'running');
  expect(await (await old.call('/api/harness')).json()).toEqual({ ready: false, skills: [], mcp: [] });
  expect(asked).not.toContain(HARNESS_PATH);
});
