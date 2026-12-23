import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'bun:test';

import { renderGitConfig, runGitConfigPath, writeRunGitConfig } from '../src/jobs/shell-git.ts';

test('셸의 git 설정: 사용자 이름과 메일만(값이 없으면 그 줄 없음), XDG ignore/attributes 는 임시 폴더로 돌린다', () => {
  expect(renderGitConfig({ name: 'Kim', email: 'kim@example.invalid' }, '/tmp/ra-x')).toBe(
    [
      '[user]',
      '\tname = "Kim"',
      '\temail = "kim@example.invalid"',
      '[core]',
      '\texcludesFile = "/tmp/ra-x/gitignore"',
      '\tattributesFile = "/tmp/ra-x/gitattributes"',
      '',
    ].join('\n'),
  );
  expect(renderGitConfig({ name: null, email: 'kim@example.invalid' }, '/tmp/ra-x')).toStartWith('[user]\n\temail = ');
  expect(renderGitConfig({ name: null, email: null }, '/tmp/ra-x')).toStartWith('[core]\n');
  // 따옴표와 역슬래시는 이스케이프, 줄바꿈은 빈칸(설정 줄을 끊어 다른 칸을 넣지 못한다)
  expect(renderGitConfig({ name: 'a"b\\c\n[core]\n\tfsmonitor = x', email: null }, '/t')).toContain(
    '\tname = "a\\"b\\\\c [core] \tfsmonitor = x"\n',
  );
});

test('설정 파일은 그 실행의 임시 폴더 안 gitconfig 에 쓴다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ra-git-'));
  try {
    writeRunGitConfig(dir, { name: 'Kim', email: null });
    expect(runGitConfigPath(dir)).toBe(join(dir, 'gitconfig'));
    expect(readFileSync(runGitConfigPath(dir), 'utf8')).toContain('\tname = "Kim"');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
