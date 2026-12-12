import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ENV_TEMPLATE, ensureEnvFile } from '../src/boot/env-template.ts';
import { ENV_KEYS, loadConfig, parsePort } from '../src/config/config.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    rmSync(d, { recursive: true, force: true });
  }
});

test('비워 둔 설정은 기본값: 포트 8780, 모델 없음', () => {
  const config = loadConfig({}, new Map(), '/home', null);
  expect(config.port).toBe(8780);
  expect(config.model).toBeNull();
  expect(config.access.allowedOrigins).toEqual([]);
});

test('OS 환경이 .env 보다 먼저다', () => {
  const file = new Map([
    [ENV_KEYS.port, '9000'],
    [ENV_KEYS.model, 'sonnet'],
  ]);
  const config = loadConfig({ [ENV_KEYS.model]: 'haiku' }, file, '/home', null);
  expect(config.port).toBe(9000);
  expect(config.model).toBe('haiku');
});

test('잘못된 포트는 기본값', () => {
  expect(parsePort('abc')).toBe(8780);
  expect(parsePort('0')).toBe(8780);
  expect(parsePort('70000')).toBe(8780);
  expect(parsePort('8781')).toBe(8781);
});

test('.env 틀은 처음 한 번만 600 권한으로 만들고 키만 담는다', () => {
  const home = mkdtempSync(join(tmpdir(), 'ra-env-'));
  dirs.push(home);
  expect(ensureEnvFile(home)).toBe(true);
  expect(readFileSync(join(home, '.env'), 'utf8')).toBe(ENV_TEMPLATE);
  if (process.platform !== 'win32') {
    expect(statSync(join(home, '.env')).mode & 0o777).toBe(0o600);
  }
  writeFileSync(join(home, '.env'), 'X=1');
  expect(ensureEnvFile(home)).toBe(false);
  expect(readFileSync(join(home, '.env'), 'utf8')).toBe('X=1');
  // 틀의 값은 모두 비어 있다(비밀값을 틀에 넣지 않는다)
  for (const line of ENV_TEMPLATE.split('\n')) {
    if (!line.startsWith('#') && line.includes('=')) {
      expect(line.endsWith('=')).toBe(true);
    }
  }
});
