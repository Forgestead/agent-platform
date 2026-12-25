import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readEnvFile } from '@forgestead/agent-core/config/env.ts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createServices, type Services } from '../src/boot/services.ts';
import { loadConfig } from '../src/config/config.ts';
import { type AppDatabase, openMemoryDatabase } from '../src/db/open.ts';
import { createHandler } from '../src/http/app.ts';
import { CONNECTION_PAGE_ONLY } from '../src/http/github-connection-routes.ts';
import { FakeGitHubServer, json } from './support/fake-github.ts';

const TOKEN = 'github_pat_TESTONLY0123456789';
const OTHER = 'github_pat_OTHER00123456789';

let home: string;
let gh: FakeGitHubServer;
let database: AppDatabase;
let services: Services;
let call: (method: string, path: string, form?: Record<string, string>, origin?: boolean) => Promise<any>;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'dev-connection-'));
  gh = new FakeGitHubServer();
  gh.on('GET /user', json(200, '{"login":"me"}', { 'github-authentication-token-expiration': '2027-03-01 00:00:00 UTC' }));
});
afterEach(async () => {
  services.stop();
  database.close();
  gh.close();
  rmSync(home, { recursive: true, force: true });
});

function open(env = `# 내 설정\nISSUE_ENABLED=false\nGITHUB_TOKEN=\nGITHUB_API_URL=${gh.url}\n`, osEnv: Record<string, string> = {}) {
  const file = join(home, '.env');
  writeFileSync(file, env);
  const config = loadConfig({ FORGESTEAD_PEERS: 'off', ...osEnv }, readEnvFile(file), home);
  database = openMemoryDatabase();
  services = createServices(config, database, { osEnv });
  const handler = createHandler(config, { status: services.status, routes: services.routes });
  const base = `http://127.0.0.1:${config.port}`;
  call = async (method, path, form, origin = true) => {
    const res = await handler(
      new Request(base + path, {
        method,
        headers: origin ? { Origin: base } : {},
        ...(form === undefined ? {} : { body: new URLSearchParams(form) }),
      }),
    );
    return res.json();
  };
}
const saved = () => readEnvFile(join(home, '.env'));

describe('GitHub 연결', () => {
  test('토큰을 확인하고 저장한 뒤 재시작 없이 이슈 에이전트가 켜진다', async () => {
    open();
    expect(await call('GET', '/api/github-connection')).toEqual({
      connected: false,
      enabled: false,
      tokenFixed: false,
      enabledFixed: false,
    });
    expect((await call('GET', '/api/system/status')).setup).toHaveLength(1);

    const r = await call('POST', '/api/github-connection', { token: ` ${TOKEN}\n` });
    expect(r).toEqual({ ok: true, result: 'GitHub 계정 me에 연결했습니다. 이슈 에이전트를 활성화했습니다.' });
    expect(await call('GET', '/api/github-connection')).toMatchObject({ connected: true, enabled: true });
    expect((await call('GET', '/api/agent/overview')).enabled).toBe(true);
    expect((await call('GET', '/api/system/status')).setup).toEqual([]);
    expect([saved().get('GITHUB_TOKEN'), saved().get('ISSUE_ENABLED')]).toEqual([TOKEN, 'true']);
    expect(readFileSync(join(home, '.env'), 'utf8')).toStartWith('# 내 설정\n');

    // 이미 만들어 둔 클라이언트도 새 토큰을 쓴다
    gh.on('GET /user/repos', json(200, '[]'));
    await call('GET', '/api/issues-repos');
    expect(gh.requests.at(-1)).toMatchObject({ authorization: `Bearer ${TOKEN}` });
    expect(await call('GET', '/api/github-connection/check')).toMatchObject({ ok: true, login: 'me', expiresAt: '2027-03-01' });
  });

  test('무효한 토큰과 틀린 모양은 저장하지 않고, 토큰을 되돌려 싣지 않는다', async () => {
    open();
    gh.on('GET /user', json(401, `{"message":"Bad credentials ${TOKEN}"}`));
    const bad = await call('POST', '/api/github-connection', { token: TOKEN });
    expect(bad.ok).toBe(false);
    expect(bad.result).toContain('만료');
    expect(JSON.stringify(bad)).not.toContain(TOKEN);
    const asked = gh.requests.length;
    expect((await call('POST', '/api/github-connection', { token: `${TOKEN} #x` })).ok).toBe(false);
    expect(gh.requests).toHaveLength(asked);
    expect(saved().get('GITHUB_TOKEN')).toBe('');
    expect((await call('GET', '/api/github-connection')).enabled).toBe(false);
  });

  test('토큰을 교체해도 꺼 둔 이슈 에이전트를 다시 켜지 않는다', async () => {
    open();
    await call('POST', '/api/github-connection', { token: TOKEN });
    expect((await call('POST', '/api/github-connection/enabled', { on: 'false' })).ok).toBe(true);
    expect(saved().get('ISSUE_ENABLED')).toBe('false');
    expect((await call('POST', '/api/github-connection', { token: OTHER })).ok).toBe(true);
    expect(saved().get('GITHUB_TOKEN')).toBe(OTHER);
    expect((await call('GET', '/api/github-connection')).enabled).toBe(false);
    expect((await call('POST', '/api/github-connection/enabled', { on: 'true' })).ok).toBe(true);
    expect((await call('GET', '/api/agent/overview')).enabled).toBe(true);
  });

  test('연결을 해제하면 토큰을 지우고 이슈 에이전트도 끈다. 토큰 없이는 켜지 못한다', async () => {
    open();
    await call('POST', '/api/github-connection', { token: TOKEN });
    expect((await call('POST', '/api/github-connection/disconnect')).ok).toBe(true);
    expect([saved().get('GITHUB_TOKEN'), saved().get('ISSUE_ENABLED')]).toEqual(['', 'false']);
    expect(await call('GET', '/api/github-connection')).toMatchObject({ connected: false, enabled: false });
    expect((await call('POST', '/api/github-connection/enabled', { on: 'true' })).ok).toBe(false);
    expect((await call('GET', '/api/github-connection/check')).ok).toBe(false);
  });

  test('화면이 아닌 요청은 바꾸지 못한다', async () => {
    open();
    for (const [path, form] of [
      ['/api/github-connection', { token: TOKEN }],
      ['/api/github-connection/disconnect', {}],
      ['/api/github-connection/enabled', { on: 'true' }],
    ] as const) {
      expect(await call('POST', path, form, false)).toEqual({ ok: false, result: CONNECTION_PAGE_ONLY });
    }
    expect(gh.requests).toEqual([]);
  });

  test('환경 변수로 준 토큰은 화면에서 바꾸지 못한다', async () => {
    open(undefined, { GITHUB_TOKEN: OTHER });
    expect(await call('GET', '/api/github-connection')).toMatchObject({ connected: true, tokenFixed: true, enabledFixed: false });
    expect((await call('POST', '/api/github-connection', { token: TOKEN })).result).toContain('환경 변수');
    expect((await call('POST', '/api/github-connection/disconnect')).ok).toBe(false);
    expect(saved().get('GITHUB_TOKEN')).toBe('');
  });
});
