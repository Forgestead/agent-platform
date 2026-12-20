import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { arch, platform, tmpdir } from 'node:os';
import { join } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { afterEach, expect, test } from 'bun:test';

import { captureRunInfo } from '../src/experiment/run-info.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    rmSync(d, { recursive: true, force: true });
  }
});

function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'ra-runinfo-'));
  dirs.push(d);
  return d;
}

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, env: cleanEnv() });
  expect(r.status).toBe(0);
}

test('git 저장소가 아니면 커밋, 변경 칸은 null 이고 OS 는 적는다', () => {
  expect(captureRunInfo(temp())).toEqual({ gitCommit: null, gitDirty: null, platform: `${platform()} ${arch()}` });
});

test('git 저장소면 HEAD 커밋과 추적 파일의 변경 여부(추적하지 않는 파일은 세지 않는다)', () => {
  const d = temp();
  git(d, 'init', '-q');
  writeFileSync(join(d, 'a.txt'), '1');
  git(d, 'add', 'a.txt');
  git(d, 'commit', '-q', '-m', 'init');
  writeFileSync(join(d, 'new.txt'), 'untracked');
  const clean = captureRunInfo(d);
  expect(clean.gitCommit).toMatch(/^[0-9a-f]{40}$/);
  expect(clean.gitDirty).toBe(false);
  writeFileSync(join(d, 'a.txt'), '2');
  expect(captureRunInfo(d)).toMatchObject({ gitCommit: clean.gitCommit, gitDirty: true });
});

test('커밋이 없는 새 저장소는 커밋 null', () => {
  const d = temp();
  git(d, 'init', '-q');
  expect(captureRunInfo(d)).toMatchObject({ gitCommit: null, gitDirty: null });
});
