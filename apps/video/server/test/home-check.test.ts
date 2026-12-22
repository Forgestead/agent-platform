import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { DB_FILE } from '../src/app-info.ts';
import { misplacedHomeWarning, SOURCE_HOME } from '../src/boot/home-check.ts';

const dirs: string[] = [];

function tempDir(withDb: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'video-home-check-'));
  dirs.push(dir);
  if (withDb) {
    writeFileSync(join(dir, DB_FILE), '');
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('홈이 쓰던 곳과 다른가', () => {
  test('소스 기준 폴더는 server/ 다', () => {
    expect(SOURCE_HOME).toBe(resolve(import.meta.dir, '..'));
  });

  test('홈에 DB 가 없고 소스 기준 폴더에 있으면 두 경로를 적어 경고한다', () => {
    const home = tempDir(false);
    const source = tempDir(true);
    const warning = misplacedHomeWarning(home, source);
    expect(warning).not.toBeNull();
    expect(warning).toContain(home);
    expect(warning).toContain(source);
    expect(warning).toContain('bun run dev');
  });

  test('홈에 DB 가 있으면(쓰던 홈) 경고하지 않는다', () => {
    expect(misplacedHomeWarning(tempDir(true), tempDir(true))).toBeNull();
  });

  test('소스 기준 폴더에도 DB 가 없으면(처음 설치) 경고하지 않는다', () => {
    expect(misplacedHomeWarning(tempDir(false), tempDir(false))).toBeNull();
  });

  test('홈이 소스 기준 폴더 자신이면 경고하지 않는다', () => {
    const dir = tempDir(true);
    expect(misplacedHomeWarning(dir, dir)).toBeNull();
  });
});
