import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { DEFAULT_PORT } from '../src/app-info.ts';
import { ensureEnvFile, ENV_TEMPLATE } from '../src/boot/env-template.ts';
import { ENV_KEYS, loadConfig, RETIRED_KEYS, retiredKeyUses, retiredKeyWarnings } from '../src/config/config.ts';

const homes: string[] = [];

function tempHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'video-config-'));
  homes.push(home);
  return home;
}

afterEach(() => {
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
});

describe('설정 읽기', () => {
  test('비워 두면 기본값으로 돈다(필수 설정에 기본값 없는 자리가 없다)', () => {
    const home = tempHome();
    const config = loadConfig({}, new Map(), home);
    expect(config.port).toBe(DEFAULT_PORT);
    expect(DEFAULT_PORT).toBe(8790);
    expect(config.home).toBe(home);
    expect(config.projectsDir).toBe(join(home, 'projects'));
    expect(config.model).toBeNull();
    expect(config.effort).toBeNull();
    expect(config.claudeExecutable).toBeNull();
    expect(config.access.allowedOrigins).toEqual([]);
  });

  test('키 이름은 VIDEO_AGENT_* 다(dev DEV_AGENT_*, research RESEARCH_AGENT_* 와 같은 꼴)', () => {
    expect(ENV_KEYS.port).toBe('VIDEO_AGENT_PORT');
    expect(ENV_KEYS.model).toBe('VIDEO_AGENT_MODEL');
    expect(ENV_KEYS.effort).toBe('VIDEO_AGENT_EFFORT');
  });

  test('OS 환경이 .env 보다 먼저다', () => {
    const config = loadConfig(
      { VIDEO_AGENT_PORT: '9001', VIDEO_AGENT_MODEL: 'haiku' },
      new Map([
        ['VIDEO_AGENT_PORT', '9002'],
        ['VIDEO_AGENT_MODEL', 'sonnet'],
        ['VIDEO_AGENT_EFFORT', 'low'],
      ]),
      tempHome(),
    );
    expect(config.port).toBe(9001);
    expect(config.model).toBe('haiku');
    expect(config.effort).toBe('low');
  });

  test('잘못된 포트는 기본값으로 돈다', () => {
    for (const bad of ['abc', '0', '70000', '-3', '80.5']) {
      expect(loadConfig({ VIDEO_AGENT_PORT: bad }, new Map(), tempHome()).port).toBe(DEFAULT_PORT);
    }
  });

  test('허용 Origin 의 호스트는 허용 호스트가 된다', () => {
    const config = loadConfig({ ACCESS_ALLOWED_ORIGINS: 'https://box.example:8443' }, new Map(), tempHome());
    expect(config.access.allowedOrigins).toEqual(['https://box.example:8443']);
    expect(config.access.allowedHosts.has('box.example')).toBe(true);
  });

  test('Claude Code 실행 파일을 고를 수 있다', () => {
    expect(loadConfig({ CLAUDE_EXE_COMMAND: ' /opt/claude ' }, new Map(), tempHome()).claudeExecutable).toBe('/opt/claude');
  });
});

describe('0.2.0 에서 바뀐 옛 키(0.4.0 부터 읽지 않는다)', () => {
  test('옛 키(VIDEO_PORT, VIDEO_MODEL, VIDEO_EFFORT)에 값이 있어도 읽지 않고 기본값으로 돈다', () => {
    const config = loadConfig({ VIDEO_PORT: '9100', VIDEO_MODEL: 'opus' }, new Map([['VIDEO_EFFORT', 'low']]), tempHome());
    expect(config.port).toBe(DEFAULT_PORT);
    expect(config.model).toBeNull();
    expect(config.effort).toBeNull();
  });

  test('지금 키의 값은 옛 키와 섞여 있어도 그대로 쓴다', () => {
    const config = loadConfig(
      { VIDEO_AGENT_MODEL: 'haiku', VIDEO_PORT: '9001' },
      new Map([
        ['VIDEO_MODEL', 'opus'],
        ['VIDEO_AGENT_PORT', '9002'],
      ]),
      tempHome(),
    );
    expect(config.model).toBe('haiku');
    expect(config.port).toBe(9002);
  });

  test('값이 남은 옛 키마다 읽지 않는다고 한 줄 경고한다(값은 찍지 않는다)', () => {
    const uses = retiredKeyUses({ VIDEO_PORT: '9100', VIDEO_AGENT_MODEL: 'haiku' }, new Map([['VIDEO_MODEL', 'opus']]));
    expect(uses).toEqual([
      { old: 'VIDEO_PORT', now: 'VIDEO_AGENT_PORT', replaced: false },
      { old: 'VIDEO_MODEL', now: 'VIDEO_AGENT_MODEL', replaced: true },
    ]);
    const lines = retiredKeyWarnings(uses);
    expect(lines).toEqual([
      '옛 설정 키 VIDEO_PORT 는 0.4.0 부터 읽지 않습니다. VIDEO_AGENT_PORT 로 바꾸세요(지금은 기본값으로 돕니다).',
      '옛 설정 키 VIDEO_MODEL 는 0.4.0 부터 읽지 않습니다. VIDEO_AGENT_MODEL 에 값이 있으니 옛 줄을 지우세요(OS 환경변수면 그 변수).',
    ]);
    for (const line of lines) {
      expect(line).not.toContain('9100');
      expect(line).not.toContain('opus');
      expect(line).not.toContain('haiku');
    }
  });

  test('옛 키가 없거나 값이 비었으면(0.1.0 틀 그대로) 경고하지 않는다', () => {
    expect(retiredKeyUses({}, new Map())).toEqual([]);
    expect(retiredKeyUses({ VIDEO_EFFORT: ' ' }, new Map([['VIDEO_MODEL', '']]))).toEqual([]);
    expect(retiredKeyUses({ VIDEO_AGENT_PORT: '9001' }, new Map([['VIDEO_AGENT_MODEL', 'haiku']]))).toEqual([]);
  });

  test('옛 키는 모두 지금 읽는 키로 이어지고, 지금 키와 겹치지 않는다', () => {
    const now = new Set<string>(Object.values(ENV_KEYS));
    for (const [old, next] of Object.entries(RETIRED_KEYS)) {
      expect(now.has(next)).toBe(true);
      expect(now.has(old)).toBe(false);
    }
  });
});

describe('.env 틀', () => {
  test('없으면 소유자만 읽고 쓰는 틀을 만든다', () => {
    const home = tempHome();
    expect(ensureEnvFile(home)).toBe(true);
    const file = join(home, '.env');
    expect(readFileSync(file, 'utf8')).toBe(ENV_TEMPLATE);
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  test('이미 있으면 건드리지 않는다', () => {
    const home = tempHome();
    writeFileSync(join(home, '.env'), 'VIDEO_AGENT_PORT=9100\n');
    expect(ensureEnvFile(home)).toBe(false);
    expect(readFileSync(join(home, '.env'), 'utf8')).toBe('VIDEO_AGENT_PORT=9100\n');
  });

  test('틀의 키는 모두 설정이 읽는 키다', () => {
    const keys = [...ENV_TEMPLATE.matchAll(/^#?\s*([A-Z_]+)=/gm)].map((m) => m[1]);
    expect(keys.sort()).toEqual(Object.values(ENV_KEYS).sort());
  });

  test('저장소 루트의 .env.example 은 틀과 글자까지 같다', () => {
    expect(readFileSync(join(import.meta.dir, '../../.env.example'), 'utf8')).toBe(ENV_TEMPLATE);
  });

  test('틀의 값은 모두 비어 있다(비밀값을 틀에 넣지 않는다)', () => {
    for (const line of ENV_TEMPLATE.split('\n')) {
      if (!line.startsWith('#') && line.includes('=')) {
        expect(line.endsWith('=')).toBe(true);
      }
    }
  });
});
