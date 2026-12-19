import { describe, expect, test } from 'bun:test';

import { DEFAULT_PORT_ENV, sessionEnv } from '../src/claude/session-env.ts';
import { credentialBlock } from '../src/platform/credential-block.ts';

/** 세션 환경(`claude/session-env.ts`). dev 에서는 엔진 시험(「세션 환경」)이 거쳐 보던 것을 바로 본다. */
describe('세션 환경', () => {
  const base = { PATH: '/bin', GRADLE_OPTS: '-Xmx1g' };

  test('앱이 주는 값을 얹는다: 포트, gradle 데몬 끔, Bash 상한', () => {
    const env = sessionEnv(base, { port: 8777, teams: true, timeoutMs: 30 * 60_000 });
    expect(env).toEqual({
      PATH: '/bin',
      DEV_AGENT_PORT: '8777',
      GRADLE_OPTS: '-Xmx1g -Dorg.gradle.daemon=false',
      BASH_DEFAULT_TIMEOUT_MS: '600000',
      BASH_MAX_TIMEOUT_MS: String(29 * 60_000),
    });
    expect(DEFAULT_PORT_ENV).toBe('DEV_AGENT_PORT');
    // 원래 객체는 그대로
    expect(base).toEqual({ PATH: '/bin', GRADLE_OPTS: '-Xmx1g' });
  });

  test('Bash 상한은 실행 상한보다 1분 짧게, 10분~50분 사이', () => {
    const max = (timeoutMs: number) => sessionEnv({}, { teams: true, timeoutMs }).BASH_MAX_TIMEOUT_MS;
    expect(max(0)).toBe('600000');
    expect(max(5 * 60_000)).toBe('600000');
    expect(max(120 * 60_000)).toBe('3000000');
  });

  test('포트 변수 이름을 줄 수 있고, 포트가 없으면 넣지 않는다', () => {
    expect(sessionEnv({}, { port: 9000, portEnv: 'RESEARCH_AGENT_PORT', teams: true, timeoutMs: 0 })).toMatchObject({
      RESEARCH_AGENT_PORT: '9000',
    });
    expect(sessionEnv({}, { port: 9000, portEnv: 'RESEARCH_AGENT_PORT', teams: true, timeoutMs: 0 }).DEV_AGENT_PORT).toBeUndefined();
    const none = sessionEnv({}, { teams: true, timeoutMs: 0 });
    expect(Object.keys(none).some((k) => k.endsWith('_PORT'))).toBe(false);
  });

  test('팀 에이전트를 끄면 실험 변수를 0 으로', () => {
    expect(sessionEnv({}, { teams: false, timeoutMs: 0 }).CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS).toBe('0');
    expect(sessionEnv({}, { teams: true, timeoutMs: 0 }).CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS).toBeUndefined();
  });

  test('MCP 값은 얹되, 자격 차단이 마지막이라 MCP 값으로 차단을 풀 수 없다', () => {
    const env = sessionEnv(base, {
      teams: true,
      timeoutMs: 0,
      mcpEnv: { MY_MCP_KEY: 'k', GH_TOKEN: 'gho_from_mcp', GIT_TERMINAL_PROMPT: '1' },
      blockCredentials: '/empty-gh',
    });
    expect(env.MY_MCP_KEY).toBe('k');
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env).toMatchObject(credentialBlock('/empty-gh'));
    // 차단을 주지 않으면 손대지 않는다
    expect(sessionEnv(base, { teams: true, timeoutMs: 0, mcpEnv: { GH_TOKEN: 'g' } }).GH_TOKEN).toBe('g');
  });
});
