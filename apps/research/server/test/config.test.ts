import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, test } from 'bun:test';

import { ensureEnvFile, ENV_TEMPLATE } from '../src/boot/env-template.ts';
import { ENV_KEYS, loadConfig, parsePort } from '../src/config/config.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    rmSync(d, { recursive: true, force: true });
  }
});

test('비워 둔 설정은 기본값: 포트 8780, 모델, 생각 수준, 실행 파일 없음', () => {
  const config = loadConfig({}, new Map(), '/home', null);
  expect(config.port).toBe(8780);
  expect(config.model).toBeNull();
  expect(config.effort).toBeNull();
  expect(config.claudeExecutable).toBeNull();
  expect(config.access.allowedOrigins).toEqual([]);
});

test('OS 환경이 .env 보다 먼저다', () => {
  const file = new Map([
    [ENV_KEYS.port, '9000'],
    [ENV_KEYS.model, 'sonnet'],
    [ENV_KEYS.effort, 'low'],
    [ENV_KEYS.claudeExecutable, '/opt/claude/bin/claude'],
  ]);
  const config = loadConfig({ [ENV_KEYS.model]: 'haiku', [ENV_KEYS.effort]: ' high ' }, file, '/home', null);
  expect(config.port).toBe(9000);
  expect(config.model).toBe('haiku');
  expect(config.effort).toBe('high');
  expect(config.claudeExecutable).toBe('/opt/claude/bin/claude');
});

test('키 이름: 제품 키는 RESEARCH_AGENT_*, 실행 파일과 플랫폼 찾기는 dev, video 와 같은 키', () => {
  expect(ENV_KEYS).toEqual({
    port: 'RESEARCH_AGENT_PORT',
    model: 'RESEARCH_AGENT_MODEL',
    effort: 'RESEARCH_AGENT_EFFORT',
    claudeExecutable: 'CLAUDE_EXE_COMMAND',
    maintainRepoDir: 'RESEARCH_AGENT_MAINTAIN_REPO_DIR',
    backupDir: 'RESEARCH_AGENT_BACKUP_DIR',
    origins: 'ACCESS_ALLOWED_ORIGINS',
    hosts: 'ACCESS_ALLOWED_HOSTS',
    runDir: 'FORGESTEAD_RUN_DIR',
    peers: 'FORGESTEAD_PEERS',
  });
});

test('저장소의 .env.example 은 기동 때 만드는 .env 틀과 같고, 설정 키를 모두 담는다', () => {
  const example = readFileSync(join(import.meta.dir, '../../.env.example'), 'utf8');
  expect(example).toBe(ENV_TEMPLATE);
  for (const key of Object.values(ENV_KEYS)) {
    expect(ENV_TEMPLATE, key).toContain(`\n${key}=`);
  }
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
