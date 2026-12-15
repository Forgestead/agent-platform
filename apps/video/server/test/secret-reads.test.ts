import { expect, test } from 'bun:test';

import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { SECRET_READS } from '@forgestead/agent-core/claude/denied-tools.ts';
import { runClaude } from '@forgestead/agent-core/claude/runner.ts';
import { fakeClaude, ok } from '@forgestead/agent-core/testing/fake-claude.ts';

import type { JobKind, StageName } from '../src/api/stage-data.ts';
import { buildRequest, specFor } from '../src/jobs/requests.ts';

/**
 * core 0.1.3 은 실행기의 기본 금지(`SECRET_READS`)에 홈 비밀 자리 넷을 더했다(`~/.gnupg`, `~/.pypirc`, git XDG 자격 증명,
 * 플랫폼 알림 폴더). 모든 작업의 `Read` 도구가 그 자리를 읽지 못한다. 이 시험은 그 금지가 모든 작업 종류에 실리고, 이 앱의
 * 읽기(프로젝트 폴더 안만)와 겹치지 않는지 본다. 가짜 SDK 는 경로 규칙을 풀지 않으므로, 겹치지 않음은 「허용 규칙은
 * 모두 작업 폴더 기준이다」로 본다.
 */
const NEW_READS = ['Read(~/.gnupg/**)', 'Read(~/.pypirc)', 'Read(~/.config/git/credentials)', 'Read(~/.forgestead/**)'];
const KINDS: ReadonlyArray<readonly [JobKind, StageName | null]> = [
  ['MATERIAL', null],
  ['PLAN', null],
  ['SCRIPT', null],
  ['SCENES', null],
  ['REVISE', 'PLAN'],
];

function request(kind: JobKind, stage: StageName | null) {
  return buildRequest(specFor(kind, stage), {
    cwd: '/work/home/projects/1',
    prompt: 'p',
    appendSystemPrompt: 'ctx',
    resumeSessionId: null,
    model: 'haiku',
    effort: null,
    server: createSdkMcpServer({ name: 'video', tools: [] }),
    signal: new AbortController().signal,
    onActivity: () => {},
  });
}

test('core 의 Read 금지 열두 곳(새 넷 포함)이 모든 작업 종류의 SDK 옵션에 실린다', async () => {
  expect(SECRET_READS).toEqual(expect.arrayContaining(NEW_READS));
  for (const [kind, stage] of KINDS) {
    const fake = fakeClaude(ok());
    await runClaude(request(kind, stage), fake.deps);
    expect(fake.calls[0]!.options.disallowedTools, kind).toEqual(expect.arrayContaining([...SECRET_READS]));
  }
});

test('파일 도구의 허용 규칙은 모두 작업 폴더(프로젝트 폴더) 기준이다. 홈(~/)이나 절대 경로를 여는 규칙은 없다', () => {
  for (const [kind, stage] of KINDS) {
    const rules = request(kind, stage).allowedTools.filter((t) => /^(Read|Grep|Glob|Edit|Write)\b/.test(t));
    expect(rules, kind).toEqual(['Read(./**)', 'Glob(./**)', 'Grep(./**)']);
  }
});
