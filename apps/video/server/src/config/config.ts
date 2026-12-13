import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { type AccessConfig, accessConfig } from '@forgestead/agent-core/http/access-control.ts';
import { type EnvMap, envValue, isBlank } from '@forgestead/agent-core/config/env.ts';
import { log } from '@forgestead/agent-core/log.ts';

import pkg from '../../package.json' with { type: 'json' };

/** 화면·API 포트(설계 2장). 연구는 8780, dev 는 8777 을 쓴다. */
export const DEFAULT_PORT = 8790;

/** 프로젝트 폴더들이 놓이는 곳(홈 기준). */
export const PROJECTS_DIR = 'projects';

/** 설정 키(`.env`, OS 환경변수). 제품 키는 `VIDEO_AGENT_*`(dev `DEV_AGENT_*`, research `RESEARCH_AGENT_*` 와 같은 꼴). */
export const ENV_KEYS = {
  port: 'VIDEO_AGENT_PORT',
  model: 'VIDEO_AGENT_MODEL',
  effort: 'VIDEO_AGENT_EFFORT',
  claudeExecutable: 'CLAUDE_EXE_COMMAND',
  origins: 'ACCESS_ALLOWED_ORIGINS',
  hosts: 'ACCESS_ALLOWED_HOSTS',
} as const;

/** 0.2.0 에서 이름을 바꾼 옛 키 -> 지금 키. 옛 키는 읽지 않고, 값이 있으면 기동 때 경고만 한다. */
export const RENAMED_KEYS: Readonly<Record<string, string>> = {
  VIDEO_PORT: ENV_KEYS.port,
  VIDEO_MODEL: ENV_KEYS.model,
  VIDEO_EFFORT: ENV_KEYS.effort,
};

export interface AppConfig {
  /** 홈: `bun run dev` 를 돌린 폴더. DB·로그·`.env`·프로젝트 폴더가 여기 있다. */
  readonly home: string;
  readonly port: number;
  /** 프로젝트 폴더들의 부모(`<홈>/projects`). */
  readonly projectsDir: string;
  /** Claude 모델. null 이면 Claude Code 기본. */
  readonly model: string | null;
  readonly effort: string | null;
  /** Claude Code 실행 파일. null 이면 core 가 찾는다. */
  readonly claudeExecutable: string | null;
  readonly access: AccessConfig;
  /** 화면 빌드가 놓인 정적 파일 폴더(`server/static`). 없으면 null(API 만 돈다). */
  readonly staticDir: string | null;
  readonly version: string;
}

/**
 * 설정을 읽는다. OS 환경변수가 먼저, 그다음 홈의 `.env`(core `readEnvFile` 로 읽은 맵).
 * 모든 키에 기본값이 있어 `.env` 가 비어 있어도 뜬다. 옛 키(`RENAMED_KEYS`)에 값이 있으면 키마다 경고 한 줄을 남긴다.
 */
export function loadConfig(osEnv: EnvMap, fileEnv: ReadonlyMap<string, string>, home: string): AppConfig {
  const get = (key: string): string | null => {
    const value = envValue(osEnv, fileEnv, key);
    return isBlank(value) ? null : value.trim();
  };
  for (const line of renamedKeyWarnings(osEnv, fileEnv)) {
    log.warn(line);
  }
  return {
    home,
    port: portOf(get(ENV_KEYS.port)),
    projectsDir: join(home, PROJECTS_DIR),
    model: get(ENV_KEYS.model),
    effort: get(ENV_KEYS.effort),
    claudeExecutable: get(ENV_KEYS.claudeExecutable),
    access: accessConfig(get(ENV_KEYS.origins) ?? undefined, get(ENV_KEYS.hosts) ?? undefined),
    staticDir: findStaticDir(),
    version: pkg.version,
  };
}

/**
 * 값이 든 옛 키마다 「새 이름으로 바꾸라」는 글 한 줄. 옛 키는 읽지 않는다.
 * 값이 빈 옛 키(0.1.0 틀을 그대로 둔 `.env`)는 읽든 안 읽든 같으므로 알리지 않는다.
 */
export function renamedKeyWarnings(osEnv: EnvMap, fileEnv: ReadonlyMap<string, string>): string[] {
  return Object.entries(RENAMED_KEYS)
    .filter(([old]) => !isBlank(envValue(osEnv, fileEnv, old)))
    .map(([old, now]) => `옛 설정 키 ${old} 는 이제 읽지 않습니다. ${now} 로 바꾸세요(.env 나 OS 환경변수).`);
}

function portOf(raw: string | null): number {
  if (raw === null) {
    return DEFAULT_PORT;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65_535) {
    log.warn(`${ENV_KEYS.port} 값(${raw})이 포트 번호가 아니어서 ${DEFAULT_PORT} 를 씁니다.`);
    return DEFAULT_PORT;
  }
  return n;
}

/** 소스로 실행할 때의 화면 폴더: `server/static`(화면 앱 빌드 결과는 그 아래 `app/`). */
function findStaticDir(): string | null {
  const dir = resolve(import.meta.dir, '../../static');
  return existsSync(dir) ? dir : null;
}
