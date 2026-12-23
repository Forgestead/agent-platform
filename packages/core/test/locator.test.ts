import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { locateClaude } from '../src/claude/locator.ts';

/** dev `test/agent-tools.test.ts` 의 「Claude Code 실행 파일 찾기」 묶음을 옮긴 것. */
describe('Claude Code 실행 파일 찾기', () => {
  /** 파일 목록으로 흉내 낸 디스크. */
  const disk =
    (...files: string[]) =>
    (file: string) =>
      files.includes(file);

  test('Windows: PATH → npm 전역 → ~/.local/bin', () => {
    const home = 'C:\\Users\\me';
    const appData = 'C:\\Users\\me\\AppData\\Roaming';
    const path = 'C:\\nothing;C:\\bin';
    const local = 'C:\\Users\\me\\.local\\bin\\claude.exe';
    const npm = 'C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
    const onPath = 'C:\\bin\\claude.exe';

    expect(locateClaude('win32', home, path, appData, disk())).toBeNull();
    expect(locateClaude('win32', home, path, appData, disk(local))).toBe(local);
    expect(locateClaude('win32', home, path, appData, disk(local, npm))).toBe(npm);
    expect(locateClaude('win32', home, path, appData, disk(local, npm, onPath))).toBe(onPath);
    // APPDATA 가 없어도 홈 아래의 npm 위치를 본다
    expect(locateClaude('win32', home, path, null, disk(npm))).toBe(npm);
    // .cmd 래퍼는 찾지 않는다
    expect(locateClaude('win32', home, path, appData, disk('C:\\bin\\claude.cmd', 'C:\\bin\\claude'))).toBeNull();
  });

  test('유닉스: PATH → Homebrew → /usr/local/bin → ~/.claude/local → ~/.local/bin', () => {
    const home = '/home/me';
    expect(locateClaude('linux', home, '', null, disk('/home/me/.local/bin/claude.exe'))).toBeNull();
    expect(locateClaude('linux', home, '', null, disk('/home/me/.local/bin/claude'))).toBe('/home/me/.local/bin/claude');
    expect(locateClaude('darwin', home, '/a:/b', null, disk('/home/me/.local/bin/claude', '/opt/homebrew/bin/claude'))).toBe(
      '/opt/homebrew/bin/claude',
    );
    expect(locateClaude('darwin', home, '/a: :/b', undefined, disk('/opt/homebrew/bin/claude', '/b/claude'))).toBe('/b/claude');
  });

  test('실제 디스크에서 일반 파일만 찾는다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-core-locate-'));
    try {
      const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
      // 같은 이름의 폴더는 실행 파일이 아니다
      mkdirSync(join(dir, 'a', name), { recursive: true });
      mkdirSync(join(dir, 'b'));
      writeFileSync(join(dir, 'b', name), '');
      const path = [join(dir, 'missing'), join(dir, 'a'), join(dir, 'b')].join(process.platform === 'win32' ? ';' : ':');
      expect(locateClaude(process.platform, join(dir, 'home'), path, null)).toBe(join(dir, 'b', name));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
