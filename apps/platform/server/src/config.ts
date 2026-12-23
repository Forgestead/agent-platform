import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

import { type EnvMap, isBlank } from '@forgestead/agent-core/config/env.ts';

/** 설정 키는 여기 한 곳에서 정한다. 사람이 바꾸는 것은 화면의 「설정」에 두고, 여기에는 띄우기 전에 정해야 하는 것만 둔다. */
export const ENV_KEYS = { port: 'AGENT_PLATFORM_PORT', home: 'AGENT_PLATFORM_HOME' } as const;

export const DEFAULT_PORT = 8700;

export interface Config {
  readonly port: number;
  /** 설정과 로그, 설치한 플랫폼을 두는 폴더 */
  readonly home: string;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export function loadConfig(env: EnvMap, userHome: string = homedir()): Config {
  return { port: portOf(env[ENV_KEYS.port]), home: homeOf(env[ENV_KEYS.home], userHome) };
}

function portOf(raw: string | undefined): number {
  if (isBlank(raw)) {
    return DEFAULT_PORT;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new ConfigError(`${ENV_KEYS.port} 는 1~65535 의 정수여야 합니다.`);
  }
  return n;
}

function homeOf(raw: string | undefined, userHome: string): string {
  if (isBlank(raw)) {
    return join(userHome, '.forgestead', 'platform');
  }
  const path = raw.trim().replace(/^~(?=$|[/\\])/, userHome);
  if (!isAbsolute(path)) {
    throw new ConfigError(`${ENV_KEYS.home} 는 절대 경로여야 합니다.`);
  }
  return resolve(path);
}
