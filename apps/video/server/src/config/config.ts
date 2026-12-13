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

/**
 * 0.2.0 에서 이름을 바꾼 옛 키 -> 지금 키. 0.3.x 까지는 지금 키가 비었으면 옛 키 값을 읽고 바꾸라고 경고한다.
 * 0.4.0 에서 이 표와 옛 키 읽기를 뺀다(0.3.0 에서 빼려던 것을 한 판 미뤘다).
 */
export const RENAMED_KEYS: Readonly<Record<string, string>> = {
  VIDEO_PORT: ENV_KEYS.port,
  VIDEO_MODEL: ENV_KEYS.model,
  VIDEO_EFFORT: ENV_KEYS.effort,
};

/** 옛 키 하나의 상태: 값이 든 옛 키만 나온다. `used` 면 지금 키가 비어 옛 키 값을 쓴다. */
export interface RenamedKeyUse {
  readonly old: string;
  readonly now: string;
  readonly used: boolean;
}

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
 * 모든 키에 기본값이 있어 `.env` 가 비어 있어도 뜬다. 지금 키가 비었으면 옛 키(`RENAMED_KEYS`) 값을 읽고,
 * 값이 든 옛 키마다 경고 한 줄을 남긴다(값은 찍지 않는다).
 */
export function loadConfig(osEnv: EnvMap, fileEnv: ReadonlyMap<string, string>, home: string): AppConfig {
  const value = (key: string): string | null => {
    const v = envValue(osEnv, fileEnv, key);
    return isBlank(v) ? null : v.trim();
  };
  const uses = renamedKeyUses(osEnv, fileEnv);
  /** 실제로 값을 읽는 키: 지금 키가 비고 옛 키에 값이 있으면 옛 키. */
  const source = (key: string): string => uses.find((u) => u.now === key && u.used)?.old ?? key;
  const get = (key: string): string | null => value(source(key));
  for (const line of renamedKeyWarnings(uses)) {
    log.warn(line);
  }
  return {
    home,
    port: portOf(get(ENV_KEYS.port), source(ENV_KEYS.port)),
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
 * 값이 든 옛 키들. 지금 키가 비었으면 옛 키 값을 쓴다(`used`). 값이 빈 옛 키(0.1.0 틀을 그대로 둔 `.env`)는
 * 읽든 안 읽든 같으므로 넣지 않는다.
 */
export function renamedKeyUses(osEnv: EnvMap, fileEnv: ReadonlyMap<string, string>): RenamedKeyUse[] {
  return Object.entries(RENAMED_KEYS)
    .filter(([old]) => !isBlank(envValue(osEnv, fileEnv, old)))
    .map(([old, now]) => ({ old, now, used: isBlank(envValue(osEnv, fileEnv, now)) }));
}

/** 옛 키마다 경고 한 줄. 값은 찍지 않는다(모델 이름 같은 설정도 로그에 남기지 않는다). */
export function renamedKeyWarnings(uses: readonly RenamedKeyUse[]): string[] {
  return uses.map((u) =>
    u.used
      ? `옛 설정 키 ${u.old} 의 값을 읽었습니다. ${u.now} 로 이름을 바꾸세요(0.4.0 부터 옛 키는 읽지 않습니다).`
      : `옛 설정 키 ${u.old} 줄을 지우세요(OS 환경변수면 그 변수). ${u.now} 에 값이 있어 그것을 씁니다.`,
  );
}

function portOf(raw: string | null, key: string): number {
  if (raw === null) {
    return DEFAULT_PORT;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65_535) {
    log.warn(`${key} 값(${raw})이 포트 번호가 아니어서 ${DEFAULT_PORT} 를 씁니다.`);
    return DEFAULT_PORT;
  }
  return n;
}

/** 소스로 실행할 때의 화면 폴더: `server/static`(화면 앱 빌드 결과는 그 아래 `app/`). */
function findStaticDir(): string | null {
  const dir = resolve(import.meta.dir, '../../static');
  return existsSync(dir) ? dir : null;
}
