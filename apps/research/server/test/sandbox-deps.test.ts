import { SandboxUnavailableError } from '@forgestead/agent-core/claude/types.ts';
import { expect, test } from 'bun:test';

import { missingSandboxTools, sandboxFailureHint } from '../src/jobs/sandbox-deps.ts';

test('샌드박스 도구: Linux 만 bwrap, socat 을 PATH 에서 찾는다', () => {
  const none = () => null;
  expect(missingSandboxTools('darwin', none)).toEqual([]);
  expect(missingSandboxTools('win32', none)).toEqual([]);
  expect(missingSandboxTools('linux', none)).toEqual(['bwrap', 'socat']);
  expect(missingSandboxTools('linux', (cmd) => (cmd === 'bwrap' ? '/usr/bin/bwrap' : null))).toEqual(['socat']);
  expect(missingSandboxTools('linux', (cmd) => `/usr/bin/${cmd}`)).toEqual([]);
});

test('샌드박스를 띄우지 못한 실패에만 안내를 붙인다(원래 말은 끝에 남긴다)', () => {
  for (const message of [
    'Error: sandbox required but unavailable: x',
    'sandbox is enabled but dependencies are missing: bwrap not installed',
    'sandbox is enabled but cannot start here: Ubuntu AppArmor',
  ]) {
    const chat = sandboxFailureHint(new Error(message), true);
    expect(chat?.message, message).toContain('「웹」으로 보내거나');
    expect(chat?.message).toEndWith(`Claude Code: ${message}`);
    expect(sandboxFailureHint(new Error(message), false)?.message).toStartWith('샌드박스를 띄우지 못해 실험을 실행하지 않았습니다.');
  }
  // core 가 던지는 오류(까닭을 못 받으면 이름만)도 같은 안내
  const core = sandboxFailureHint(new SandboxUnavailableError('sandbox_required_unavailable'), true);
  expect(core?.message).toContain('「웹」으로 보내거나');
  expect(core?.message).toContain('claude(agent) 이 OS·설치에서는 샌드박스를 쓸 수 없어');
  expect(sandboxFailureHint(new SandboxUnavailableError('알 수 없음'), false)?.message).toContain('bubblewrap');
  expect(sandboxFailureHint(new Error('Claude Code 가 끝나지 않았습니다'), true)).toBeNull();
  expect(sandboxFailureHint('sandbox required but unavailable', true)?.message).toContain('bubblewrap');
});
