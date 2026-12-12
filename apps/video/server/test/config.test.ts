import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ENV_TEMPLATE, ensureEnvFile } from '../src/boot/env-template.ts';
import { DEFAULT_PORT, loadConfig } from '../src/config/config.ts';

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

  test('OS 환경이 .env 보다 먼저다', () => {
    const config = loadConfig(
      { VIDEO_PORT: '9001', VIDEO_MODEL: 'haiku' },
      new Map([
        ['VIDEO_PORT', '9002'],
        ['VIDEO_MODEL', 'sonnet'],
        ['VIDEO_EFFORT', 'low'],
      ]),
      tempHome(),
    );
    expect(config.port).toBe(9001);
    expect(config.model).toBe('haiku');
    expect(config.effort).toBe('low');
  });

  test('잘못된 포트는 기본값으로 돈다', () => {
    for (const bad of ['abc', '0', '70000', '-3', '80.5']) {
      expect(loadConfig({ VIDEO_PORT: bad }, new Map(), tempHome()).port).toBe(DEFAULT_PORT);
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
    writeFileSync(join(home, '.env'), 'VIDEO_PORT=9100\n');
    expect(ensureEnvFile(home)).toBe(false);
    expect(readFileSync(join(home, '.env'), 'utf8')).toBe('VIDEO_PORT=9100\n');
  });

  test('틀의 키는 모두 설정이 읽는 키다', () => {
    const keys = [...ENV_TEMPLATE.matchAll(/^#?\s*([A-Z_]+)=/gm)].map((m) => m[1]);
    expect(keys.sort()).toEqual(
      ['ACCESS_ALLOWED_HOSTS', 'ACCESS_ALLOWED_ORIGINS', 'CLAUDE_EXE_COMMAND', 'VIDEO_EFFORT', 'VIDEO_MODEL', 'VIDEO_PORT'].sort(),
    );
  });
});
