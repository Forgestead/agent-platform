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
 * 모든 키에 기본값이 있어 `.env` 가 비어 있어도 뜬다.
 */
export function loadConfig(osEnv: EnvMap, fileEnv: ReadonlyMap<string, string>, home: string): AppConfig {
  const get = (key: string): string | null => {
    const value = envValue(osEnv, fileEnv, key);
    return isBlank(value) ? null : value.trim();
  };
  return {
    home,
    port: portOf(get('VIDEO_PORT')),
    projectsDir: join(home, PROJECTS_DIR),
    model: get('VIDEO_MODEL'),
    effort: get('VIDEO_EFFORT'),
    claudeExecutable: get('CLAUDE_EXE_COMMAND'),
    access: accessConfig(get('ACCESS_ALLOWED_ORIGINS') ?? undefined, get('ACCESS_ALLOWED_HOSTS') ?? undefined),
    staticDir: findStaticDir(),
    version: pkg.version,
  };
}

function portOf(raw: string | null): number {
  if (raw === null) {
    return DEFAULT_PORT;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65_535) {
    log.warn(`VIDEO_PORT 값(${raw})이 포트 번호가 아니어서 ${DEFAULT_PORT} 를 씁니다.`);
    return DEFAULT_PORT;
  }
  return n;
}

/** 소스로 실행할 때의 화면 폴더: `server/static`(화면 앱 빌드 결과는 그 아래 `app/`). */
function findStaticDir(): string | null {
  const dir = resolve(import.meta.dir, '../../static');
  return existsSync(dir) ? dir : null;
}
