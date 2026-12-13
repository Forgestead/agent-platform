import { describe, expect, test } from 'bun:test';

import { inWorkDir, WORK_DIR_RULE, WORK_DIR_TOOLS } from '../src/claude/path-rules.ts';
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

  test('실측한 파일 도구 밖의 이름은 던진다(셸, 맞춤 도구, 이미 규칙이 붙은 것, 대소문자 다름)', () => {
    for (const name of ['Bash', 'mcp__research__save', 'Read(./src/**)', 'read', 'NotebookEdit', '']) {
      expect(() => inWorkDir('Read', name), name).toThrow('경로 규칙을 실측한 파일 도구');
    }
  });

  test('실행기는 경로 규칙을 바꾸지 않고 SDK 의 allowedTools 로 넘긴다', async () => {
    const fake = fakeClaude(ok());
    const allowed = [...inWorkDir('Read', 'Grep', 'Glob'), 'mcp__research__save'];
    await runClaude(request({ allowedTools: allowed }), fake.deps);
    expect(fake.calls[0]!.options.allowedTools).toEqual(['Read(./**)', 'Grep(./**)', 'Glob(./**)', 'mcp__research__save']);
  });
});
