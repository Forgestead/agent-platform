import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import { type EnvMap, isBlank } from '@forgestead/agent-core/config/env.ts';
import { realPathOr } from '@forgestead/agent-core/platform/real-path.ts';

/** 설정 키는 여기 한 곳에서 정한다. 사람이 바꾸는 것은 화면에 두고, 여기에는 띄우기 전에 정해야 하는 것만 둔다. */
export const ENV_KEYS = {
  port: 'AGENT_PLATFORM_PORT',
  home: 'AGENT_PLATFORM_HOME',
  platformsDir: 'AGENT_PLATFORM_DATA',
  phonePort: 'AGENT_PLATFORM_PHONE_PORT',
  token: 'AGENT_PLATFORM_GITHUB_TOKEN',
  /** 플랫폼과 같은 키. 플랫폼은 틀의 환경을 물려받는다 */
  claudeExecutable: 'CLAUDE_EXE_COMMAND',
} as const;

export const DEFAULT_PORT = 8700;
export const DEFAULT_PHONE_PORT = 8801;

export interface Config {
  readonly port: number;
  /** 폰이 붙는 문(127.0.0.1). 화면과 다른 리스너다 */
  readonly phonePort: number;
  /** 비공개 저장소의 릴리스를 받을 때만 쓰는 GitHub 토큰(읽기만). 저장소를 공개하면 필요 없다 */
  readonly token: string | undefined;
  /** Claude Code 실행 파일. 없으면 스스로 찾는다 */
  readonly claudeExecutable: string | undefined;
  /** 틀의 설정과 로그, 등록한 폰을 두는 폴더 */
  readonly home: string;
  /**
   * 설치한 플랫폼과 그 기록을 두는 폴더(`<이 폴더>/<id>`). 틀의 홈과 따로 둔다: 플랫폼의 Claude 세션은 비밀이 있는 `~/.forgestead` 를
   * 읽지 못하는데, 플랫폼은 자기 홈 안에 저장소 사본과 프로젝트를 만들어 세션을 거기서 돌린다.
   */
  readonly platformsDir: string;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export function loadConfig(env: EnvMap, runDir: string, userHome: string = homedir()): Config {
  const own = dirOf(env, ENV_KEYS.home, userHome);
  // 틀의 홈만 바꾸면(확인용 인스턴스) 플랫폼도 그 안에 둔다. 사람이 쓰는 것을 건드리지 않게
  const platformsDir =
    dirOf(env, ENV_KEYS.platformsDir, userHome) ?? (own === null ? join(userHome, 'agent-platform-data') : join(own, 'platforms'));
  const blocked = [join(userHome, '.forgestead'), runDir].find((b) => within(platformsDir, b));
  if (blocked !== undefined) {
    throw new ConfigError(
      `플랫폼을 두는 폴더(${platformsDir})가 Claude 세션이 읽지 못하는 ${blocked} 안에 있습니다. ${ENV_KEYS.platformsDir}로 그 밖의 폴더를 정하세요.`,
    );
  }
  return {
    port: portOf(env, ENV_KEYS.port, DEFAULT_PORT),
    phonePort: portOf(env, ENV_KEYS.phonePort, DEFAULT_PHONE_PORT),
    token: env[ENV_KEYS.token]?.trim() || undefined,
    claudeExecutable: env[ENV_KEYS.claudeExecutable]?.trim() || undefined,
    home: own ?? join(userHome, '.forgestead', 'platform'),
    platformsDir,
  };
}

function portOf(env: EnvMap, key: string, fallback: number): number {
  const raw = env[key];
  if (isBlank(raw)) {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new ConfigError(`${key}는 1~65535의 정수여야 합니다.`);
  }
  return n;
}

function dirOf(env: EnvMap, key: string, userHome: string): string | null {
  const raw = env[key];
  if (isBlank(raw)) {
    return null;
  }
  const path = raw.trim().replace(/^~(?=$|[/\\])/, userHome);
  if (!isAbsolute(path)) {
    throw new ConfigError(`${key}는 절대 경로여야 합니다.`);
  }
  return resolve(path);
}

/** `path` 가 `root` 이거나 그 안인가. 있는 폴더는 링크를 푼 경로로 견준다. */
function within(path: string, root: string): boolean {
  const way = relative(realPathOr(root), realPathOr(path));
  return way === '' || (!isAbsolute(way) && way !== '..' && !way.startsWith(`..${sep}`));
}
