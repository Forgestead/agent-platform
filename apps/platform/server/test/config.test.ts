import { join, resolve } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { ConfigError, loadConfig } from '../src/config.ts';

const USER = resolve('/users/someone');
const RUN = join(USER, '.forgestead', 'run');
const load = (env: Record<string, string>) => loadConfig(env, RUN, USER);

describe('폴더', () => {
  test('플랫폼은 Claude 세션이 읽지 못하는 ~/.forgestead 밖에 둔다', () => {
    expect(load({})).toMatchObject({ home: join(USER, '.forgestead', 'platform'), platformsDir: join(USER, 'agent-platform-data') });
    for (const dir of ['~/.forgestead', '~/.forgestead/platform/platforms', RUN]) {
      expect(() => load({ AGENT_PLATFORM_DATA: dir })).toThrow(ConfigError);
    }
    expect(() => load({ AGENT_PLATFORM_HOME: '~/.forgestead/other' })).toThrow('AGENT_PLATFORM_DATA');
    expect(load({ AGENT_PLATFORM_DATA: '~/.forgestead-data' }).platformsDir).toBe(join(USER, '.forgestead-data'));
  });

  test('틀의 홈만 바꾸면 플랫폼도 그 안에 둔다', () => {
    const home = join(USER, 'trial');
    expect(load({ AGENT_PLATFORM_HOME: home })).toMatchObject({ home, platformsDir: join(home, 'platforms') });
    expect(load({ AGENT_PLATFORM_HOME: home, AGENT_PLATFORM_DATA: '~/data' }).platformsDir).toBe(join(USER, 'data'));
    expect(() => load({ AGENT_PLATFORM_DATA: 'data' })).toThrow('절대 경로');
  });
});
