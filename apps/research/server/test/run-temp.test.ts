import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { KINDS, SANDBOX_KINDS, STALE_RUN_TEMP_MS } from '../src/jobs/kinds.ts';
import { sweepStaleRunTempDirs } from '../src/jobs/run-temp.ts';

const HOUR = 3_600_000;
const posix = process.platform !== 'win32';
const bases: string[] = [];

afterEach(() => {
  for (const b of bases.splice(0)) {
    rmSync(b, { recursive: true, force: true });
  }
});

function base(): string {
  const b = mkdtempSync(join(tmpdir(), 'ra-sweep-'));
  bases.push(b);
  return b;
}

/** `base` 아래에 폴더를 만들고 바뀐 시각을 `ageMs` 전으로 돌린다. */
function dirAged(b: string, name: string, ageMs: number, now: number): string {
  const dir = join(b, name);
  mkdirSync(join(dir, 'claude-501'), { recursive: true });
  writeFileSync(join(dir, 'claude-501', 'out.txt'), 'x');
  const t = (now - ageMs) / 1000;
  utimesSync(dir, t, t);
  return dir;
}

describe('남은 실행 임시 폴더 치우기(sweepStaleRunTempDirs)', () => {
  test('상한은 샌드박스 작업의 가장 긴 상한보다 길다', () => {
    for (const k of SANDBOX_KINDS) {
      expect(STALE_RUN_TEMP_MS).toBeGreaterThan(KINDS[k].timeoutMs);
    }
  });

  test.if(posix)('오래된 ra-XXXXXX 만 지우고 젊은 것, 다른 이름, 파일, 링크는 둔다', () => {
    const b = base();
    const now = Date.now();
    const old = dirAged(b, 'ra-Ab12Cd', 3 * HOUR, now);
    const young = dirAged(b, 'ra-Ef34Gh', HOUR, now);
    const otherName = dirAged(b, 'ra-longer-name', 3 * HOUR, now);
    const prefixOnly = dirAged(b, 'rax-Ab12Cd', 3 * HOUR, now);
    const file = join(b, 'ra-File01');
    writeFileSync(file, 'x');
    utimesSync(file, (now - 3 * HOUR) / 1000, (now - 3 * HOUR) / 1000);
    // 오래된 링크가 가리키는 폴더를 따라가 지우지 않는다
    const target = dirAged(b, 'keep-target', 3 * HOUR, now);
    const link = join(b, 'ra-Link01');
    symlinkSync(target, link);

    const removed = sweepStaleRunTempDirs(2 * HOUR, b, now);

    expect(removed).toEqual([old]);
    expect(existsSync(old)).toBe(false);
    for (const kept of [young, otherName, prefixOnly, file, target, link]) {
      expect(existsSync(kept)).toBe(true);
    }
  });

  test.if(posix)('다른 사용자의 폴더는 두고, uid 가 없으면(Windows) 아무것도 하지 않는다', () => {
    const b = base();
    const now = Date.now();
    const old = dirAged(b, 'ra-Zz99Yy', 3 * HOUR, now);
    const me = process.getuid!();
    expect(sweepStaleRunTempDirs(2 * HOUR, b, now, me + 1)).toEqual([]);
    expect(sweepStaleRunTempDirs(2 * HOUR, b, now, null)).toEqual([]);
    expect(existsSync(old)).toBe(true);
  });

  test('없는 폴더는 빈 목록', () => {
    expect(sweepStaleRunTempDirs(HOUR, join(tmpdir(), 'ra-sweep-none-404'))).toEqual([]);
  });
});
