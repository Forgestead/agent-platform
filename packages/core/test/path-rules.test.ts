import { describe, expect, test } from 'bun:test';

import { SECRET_READS } from '../src/claude/denied-tools.ts';
import { HOME_SECRET_PATHS, inWorkDir, WORK_DIR_RULE, WORK_DIR_TOOLS } from '../src/claude/path-rules.ts';
import { runClaude } from '../src/claude/runner.ts';
import { fakeClaude, ok } from '../src/testing/fake-claude.ts';
import { request } from './support/runner-request.ts';

describe('inWorkDir', () => {
  test('파일 도구를 작업 폴더 기준 경로 규칙으로 바꾼다(차례 그대로)', () => {
    expect(inWorkDir('Read', 'Grep')).toEqual(['Read(./**)', 'Grep(./**)']);
    expect(inWorkDir('Edit', 'Write', 'Glob')).toEqual(['Edit(./**)', 'Write(./**)', 'Glob(./**)']);
    expect(inWorkDir()).toEqual([]);
    expect(WORK_DIR_RULE).toBe('./**');
    expect(inWorkDir(...WORK_DIR_TOOLS)).toHaveLength(WORK_DIR_TOOLS.length);
  });

  test('WORK_DIR_TOOLS 밖의 이름은 던진다(셸, 맞춤 도구, 이미 규칙이 붙은 것, 대소문자 다름)', () => {
    for (const name of ['Bash', 'mcp__research__save', 'Read(./src/**)', 'read', 'NotebookEdit', '']) {
      expect(() => inWorkDir('Read', name), name).toThrow('작업 폴더 경로 규칙을 쓰는 파일 도구');
    }
  });

  test('실행기는 경로 규칙을 바꾸지 않고 SDK 의 allowedTools 로 넘긴다', async () => {
    const fake = fakeClaude(ok());
    const allowed = [...inWorkDir('Read', 'Grep', 'Glob'), 'mcp__research__save'];
    await runClaude(request({ allowedTools: allowed }), fake.deps);
    expect(fake.calls[0]!.options.allowedTools).toEqual(['Read(./**)', 'Grep(./**)', 'Glob(./**)', 'mcp__research__save']);
  });
});

describe('HOME_SECRET_PATHS', () => {
  test('권한 규칙 SECRET_READS 의 자리를 모두 샌드박스 꼴(~/)로 담고 .gnupg, .pypirc, git XDG 자격 증명, 플랫폼 알림 폴더를 더한다', () => {
    // research-agent 의 셸 금지(SHELL_SECRET_PATHS)가 이 목록을 가져다 쓴다. 바꾸면 이 시험과 제품의 목록을 함께 본다
    expect(HOME_SECRET_PATHS).toEqual([
      '~/.ssh',
      '~/.config/gh',
      '~/.git-credentials',
      '~/.netrc',
      '~/.aws',
      '~/.claude/.credentials.json',
      '~/.npmrc',
      '~/.docker/config.json',
      '~/.gnupg',
      '~/.pypirc',
      '~/.config/git/credentials',
      '~/.forgestead',
    ]);
    // 권한 규칙 `Read(~/x/**)`, `Read(~/x)` -> 샌드박스 경로 `~/x`
    const fromRules = SECRET_READS.map((rule) => /^Read\((~\/[^*()]+?)(?:\/\*\*)?\)$/.exec(rule)?.[1]);
    expect(fromRules).not.toContain(undefined);
    for (const path of fromRules) {
      expect(HOME_SECRET_PATHS).toContain(path!);
    }
    expect(new Set(HOME_SECRET_PATHS).size).toBe(HOME_SECRET_PATHS.length);
  });

  test('실행기는 denyRead 를 샌드박스 설정 그대로 SDK 에 넘긴다(enabled, failIfUnavailable 만 채운다)', async () => {
    const fake = fakeClaude(ok());
    const sandbox = { allowUnsandboxedCommands: false, filesystem: { denyRead: [...HOME_SECRET_PATHS] } };
    await runClaude(request({ permissionMode: 'acceptEdits', allowedTools: ['Bash', ...inWorkDir('Edit', 'Write')], sandbox }), fake.deps);
    expect(fake.calls[0]!.options.sandbox).toEqual({ ...sandbox, enabled: true, failIfUnavailable: true });
  });
});
