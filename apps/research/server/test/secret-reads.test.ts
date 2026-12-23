import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { SECRET_READS } from '@forgestead/agent-core/claude/denied-tools.ts';
import { HOME_SECRET_PATHS } from '@forgestead/agent-core/claude/path-rules.ts';
import { runClaude } from '@forgestead/agent-core/claude/runner.ts';
import { fakeClaude, ok } from '@forgestead/agent-core/testing/fake-claude.ts';
import { expect, test } from 'bun:test';

import { JOB_KINDS } from '../src/api/research.ts';
import { KINDS, requestFor } from '../src/jobs/kinds.ts';
import { SANDBOX_DENY_READ } from '../src/jobs/shell-reads.ts';
import { riskyFolderReason } from '../src/project/risky-folder.ts';

/**
 * core 0.1.3 은 실행기의 기본 금지(`SECRET_READS`)에 홈 비밀 자리 넷을 더했다. 모든 작업의 `Read` 도구가 그 자리를 읽지
 * 못한다. 이 시험은 그 금지가 모든 작업 종류에 실리고, 이 앱의 흐름(프로젝트 폴더 안 읽기)과 겹치지 않는지 본다.
 * 가짜 SDK 는 경로 규칙을 풀지 않으므로, 겹치지 않음은 「그 자리는 프로젝트로 등록할 수 없다」와 「허용 규칙은 모두
 * 프로젝트 폴더 기준이다」로 본다.
 */
const NEW_READS = ['Read(~/.gnupg/**)', 'Read(~/.pypirc)', 'Read(~/.config/git/credentials)', 'Read(~/.forgestead/**)'];
const NEW_PATHS = ['~/.gnupg', '~/.pypirc', '~/.config/git/credentials', '~/.forgestead'];
const HOME = '/home/u';

function request(kind: (typeof JOB_KINDS)[number]) {
  return requestFor(kind, {
    cwd: '/work/study',
    prompt: 'p',
    appendSystemPrompt: 'ctx',
    server: createSdkMcpServer({ name: 'research', tools: [] }),
    resumeSessionId: null,
    model: 'haiku',
    allowedDomains: ['pypi.org'],
    ...(KINDS[kind].sandbox ? { tempDir: '/tmp/ra-abc123' } : {}),
  });
}

test('core 의 Read 금지 열두 곳(새 넷 포함)이 모든 작업 종류의 SDK 옵션에 실린다', async () => {
  expect(SECRET_READS).toEqual(expect.arrayContaining(NEW_READS));
  for (const kind of JOB_KINDS) {
    const fake = fakeClaude(ok());
    await runClaude(request(kind), fake.deps);
    expect(fake.calls[0]!.options.disallowedTools, kind).toEqual(expect.arrayContaining([...SECRET_READS]));
  }
});

test('새로 막는 자리는 프로젝트로 등록할 수 없다(그 안의 폴더도). 그래서 프로젝트 폴더 안 읽기와 겹치지 않는다', () => {
  for (const path of NEW_PATHS) {
    const abs = path.replace('~', HOME);
    expect(riskyFolderReason(abs, { home: HOME, windows: false }), abs).not.toBeNull();
    expect(riskyFolderReason(`${abs}/study`, { home: HOME, windows: false }), abs).not.toBeNull();
  }
});

test('파일 도구의 허용 규칙은 모두 작업 폴더(프로젝트 폴더) 기준이다. 홈(~/)이나 절대 경로를 여는 규칙은 없다', () => {
  for (const kind of JOB_KINDS) {
    const rules = request(kind).allowedTools.filter((t) => /^(Read|Grep|Glob|Edit|Write)\(/.test(t));
    for (const rule of rules) {
      // `./**` 는 작업 폴더 안, `/RESEARCH.md` 는 작업 폴더 기준(Claude Code 권한 규칙의 `/`)
      expect(rule, `${kind}: ${rule}`).toMatch(/^(Read|Grep|Glob|Edit|Write)\((\.\/\*\*|\/RESEARCH\.md)\)$/);
    }
  }
});

test('셸 금지(denyRead)에는 core 의 홈 비밀 자리가 한 번씩 든다(core 0.1.3 으로 옮겨 온 두 자리가 두 번 들지 않게)', () => {
  for (const path of HOME_SECRET_PATHS) {
    expect(
      SANDBOX_DENY_READ.filter((p) => p === path),
      path,
    ).toHaveLength(1);
  }
  expect(new Set(SANDBOX_DENY_READ).size).toBe(SANDBOX_DENY_READ.length);
});
