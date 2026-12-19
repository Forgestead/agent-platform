import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { sessionEnv } from '../src/claude/session-env.ts';
import { cleanEnv } from '../src/platform/child-env.ts';
import { blockCredentials, credentialBlock, emptyGhConfigDir } from '../src/platform/credential-block.ts';

/**
 * 자격 차단 환경(`platform/credential-block.ts`).
 * - 값: 얹는 값, 지우는 변수(대소문자 변형 포함), 빈 gh 설정 폴더.
 * - 실제 git 에서 듣는지: 가짜 자격 도우미 두 개를 둔다(저장소별 `credential.<url>.helper` 와 전역 `credential.helper`).
 *   둘 다 임시 전역 설정 파일에 있다. 그리고 `git credential fill` 을 돌린다 — 세션 환경으로, 그리고 봇의 검증 명령 안에서.
 * - 시스템 설정(macOS 의 osxkeychain 등)과 사용자의 `~/.gitconfig` 는 읽지 않는다(GIT_CONFIG_NOSYSTEM·GIT_CONFIG_GLOBAL).
 *   그래서 이 시험은 사용자의 실제 자격을 건드리지 않는다.
 */
const git = Bun.which('git');
let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-core-cred-')));
  writeFileSync(
    join(dir, 'gitconfig'),
    '[credential "https://example.com"]\n\thelper = "!f() { echo username=u; echo password=LEAKED-URL; }; f"\n' +
      '[credential]\n\thelper = "!f() { echo username=u; echo password=LEAKED-ALL; }; f"\n',
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 }));

test('얹는 값: 빈 도우미·askpass, 터미널 묻기 끄기, ssh 막기, 빈 gh 설정 폴더', () => {
  expect(credentialBlock('/g')).toEqual({
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'core.askPass',
    GIT_CONFIG_VALUE_1: '',
    GIT_TERMINAL_PROMPT: '0',
    GIT_SSH_COMMAND: 'false',
    GH_CONFIG_DIR: '/g',
  });
});

test('지우는 변수: askpass·물려받은 GIT_CONFIG_*·ssh-agent·gh 토큰, 얹는 이름의 대소문자 변형까지', () => {
  const env = {
    PATH: '/bin',
    GIT_ASKPASS: '/Applications/Code.app/askpass.sh',
    ssh_askpass: '/usr/bin/ssh-askpass',
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_2: 'x.y',
    git_config_value_2: 'z',
    GIT_CONFIG_PARAMETERS: "'credential.helper'='store'",
    SSH_AUTH_SOCK: '/tmp/ssh-agent.sock',
    Ssh_Agent_Pid: '42',
    GH_TOKEN: 'gho_fake',
    gh_enterprise_token: 'fake',
    GITHUB_ENTERPRISE_TOKEN: 'fake',
    gh_config_dir: '/home/u/.config/gh',
    Git_Terminal_Prompt: '1',
    // 남는 것: 앱 비밀이 아닌 다른 토큰·gh 설정
    NPM_TOKEN: 'n',
    GH_HOST: 'github.example.com',
  };
  expect(blockCredentials(env, '/g')).toEqual({ PATH: '/bin', NPM_TOKEN: 'n', GH_HOST: 'github.example.com', ...credentialBlock('/g') });
  // 원래 객체는 그대로
  expect(env.GH_TOKEN).toBe('gho_fake');
});

test('빈 gh 설정 폴더: 비어 있으면 같은 폴더, 무엇이 생기면 새 폴더', () => {
  const a = emptyGhConfigDir();
  expect(readdirSync(a)).toEqual([]);
  expect(emptyGhConfigDir()).toBe(a);
  writeFileSync(join(a, 'hosts.yml'), 'github.com: {}\n');
  const b = emptyGhConfigDir();
  expect(b).not.toBe(a);
  expect(readdirSync(b)).toEqual([]);
  rmSync(a, { recursive: true, force: true });
});

test('빈 gh 설정 폴더 이름의 접두어를 줄 수 있다(기본은 dev 의 접두어)', () => {
  const dev = emptyGhConfigDir();
  expect(basename(dev).startsWith('dev-agent-gh-')).toBe(true);
  const research = emptyGhConfigDir('research-agent-gh-');
  expect(basename(research).startsWith('research-agent-gh-')).toBe(true);
  expect(readdirSync(research)).toEqual([]);
  // 비어 있으면 같은 폴더를 다시 쓴다(접두어가 같을 때)
  expect(emptyGhConfigDir('research-agent-gh-')).toBe(research);
});

function fill(env: Record<string, string>): { code: number; out: string } {
  const isolated: Record<string, string> = { ...env, GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', HOME: dir };
  // 시험을 돌리는 터미널(VS Code 등)의 askpass 가 뜨지 않게
  delete isolated.GIT_ASKPASS;
  delete isolated.SSH_ASKPASS;
  const r = Bun.spawnSync([git!, 'credential', 'fill'], {
    cwd: dir,
    env: isolated,
    stdin: new TextEncoder().encode('protocol=https\nhost=example.com\n\n'),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: r.exitCode ?? -1, out: `${r.stdout.toString()}${r.stderr.toString()}` };
}

test.skipIf(git === null)('시험 장치 확인: 막지 않으면 가짜 도우미가 답한다', () => {
  const r = fill({ ...cleanEnv(process.env), GIT_TERMINAL_PROMPT: '0' });
  expect(r.code).toBe(0);
  expect(r.out).toContain('password=LEAKED');
});

test.skipIf(git === null)('자격 차단 환경에서는 어느 도우미도 부르지 않고 묻지도 않는다', () => {
  const env = sessionEnv(cleanEnv(process.env), { port: 1, teams: true, timeoutMs: 600_000, blockCredentials: join(dir, 'gh') });
  const r = fill(env);
  expect(r.out).not.toContain('LEAKED');
  // 터미널 묻기를 껐으므로 자격을 얻지 못하고 실패로 끝난다
  expect(r.code).not.toBe(0);
});
