import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { type EnvMap, envValue, isBlank } from '@forgestead/agent-core/config/env.ts';
import { type AccessConfig, accessConfig } from '@forgestead/agent-core/http/access-control.ts';

import { APP_DIR, APP_VERSION, DEFAULT_PORT } from '../app-info.ts';

/** 앱 설정. OS 환경변수가 `.env` 보다 먼저다. 비워 둔 항목은 기본값으로 돈다(기본값 없는 필수 칸이 없다). */
export interface AppConfig {
  readonly version: string;
  readonly home: string;
  readonly port: number;
  /** Claude 모델(별칭이나 이름). null 이면 Claude Code 기본. */
  readonly model: string | null;
  /** 생각 수준(예: low, medium, high). null 이면 Claude Code 기본. */
  readonly effort: string | null;
  /** Claude Code 실행 파일. null 이면 core 가 찾는다(PATH, 흔한 설치 자리). */
  readonly claudeExecutable: string | null;
  readonly access: AccessConfig;
  /** 정적 파일 폴더(`server/static`). 화면 앱 빌드는 그 아래 `app/`. 없으면 null. */
  readonly staticDir: string | null;
}

/** 설정 키(`.env`, OS 환경변수). 제품 키는 `RESEARCH_AGENT_*`, 실행 파일은 dev, video 와 같은 `CLAUDE_EXE_COMMAND`. */
export const ENV_KEYS = {
  port: 'RESEARCH_AGENT_PORT',
  model: 'RESEARCH_AGENT_MODEL',
  effort: 'RESEARCH_AGENT_EFFORT',
  claudeExecutable: 'CLAUDE_EXE_COMMAND',
  origins: 'ACCESS_ALLOWED_ORIGINS',
  hosts: 'ACCESS_ALLOWED_HOSTS',
} as const;

export function loadConfig(osEnv: EnvMap, fileEnv: ReadonlyMap<string, string>, home: string, staticDir = defaultStaticDir()): AppConfig {
  const value = (key: string) => {
    const v = envValue(osEnv, fileEnv, key);
    return isBlank(v) ? null : v.trim();
  };
  return {
    version: APP_VERSION,
    home,
    port: parsePort(value(ENV_KEYS.port)),
    model: value(ENV_KEYS.model),
    effort: value(ENV_KEYS.effort),
    claudeExecutable: value(ENV_KEYS.claudeExecutable),
    access: accessConfig(value(ENV_KEYS.origins) ?? undefined, value(ENV_KEYS.hosts) ?? undefined),
    staticDir,
  };
}

/** 포트: 1~65535 정수가 아니면 기본값(8780). */
export function parsePort(raw: string | null): number {
  if (raw === null || !/^\d+$/.test(raw)) {
    return DEFAULT_PORT;
  }
  const n = Number(raw);
  return n >= 1 && n <= 65535 ? n : DEFAULT_PORT;
}

/** 소스에서 돌릴 때의 정적 파일 폴더: `server/static`. 화면 앱이 빌드되어 있지 않아도 폴더만 있으면 쓴다. */
function defaultStaticDir(): string | null {
  const dir = resolve(import.meta.dir, '../../static');
  return existsSync(join(dir, APP_DIR)) || existsSync(dir) ? dir : null;
}
