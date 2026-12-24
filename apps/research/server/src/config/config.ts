import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { type EnvMap, envValue, isBlank } from '@forgestead/agent-core/config/env.ts';
import { type AccessConfig, accessConfig } from '@forgestead/agent-core/http/access-control.ts';
import type { PeerOptions } from '@forgestead/agent-core/platform/peers.ts';
import { detectRunMode, type RunMode } from '@forgestead/agent-core/platform/run-mode.ts';

import { APP_DIR, APP_VERSION, DEFAULT_PORT } from '../app-info.ts';
import { PEER_ENV_KEYS, peersConfig } from './peers.ts';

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
  /** 떠 있는 플랫폼 찾기(알림 폴더, 켬/끔). 상단바 「플랫폼 전환」 메뉴가 쓴다. */
  readonly peers: PeerOptions;
  /** 「플랫폼 관리」 창이 고칠 소스 저장소. null 이면 홈과 그 위 폴더에서 찾는다. */
  readonly maintainRepoDir: string | null;
  /** 기록(DB) 백업을 둘 폴더. null 이면 홈의 `backups/`. */
  readonly backupDir: string | null;
  /** 실행 방식. `systemd` 면 화면의 「재시작」을 받는다(종료 코드 10 이면 다시 띄운다). */
  readonly runMode: RunMode;
  /** 정적 파일 폴더(`server/static`). 화면 앱 빌드는 그 아래 `app/`. 없으면 null. */
  readonly staticDir: string | null;
}

/**
 * 설정 키(`.env`, OS 환경변수). 제품 키는 `RESEARCH_AGENT_*`, 실행 파일은 dev, video 와 같은 `CLAUDE_EXE_COMMAND`.
 * 플랫폼 찾기의 둘(`FORGESTEAD_RUN_DIR`, `FORGESTEAD_PEERS`)도 세 제품이 같이 쓴다(`peers.ts`).
 */
export const ENV_KEYS = {
  port: 'RESEARCH_AGENT_PORT',
  model: 'RESEARCH_AGENT_MODEL',
  effort: 'RESEARCH_AGENT_EFFORT',
  claudeExecutable: 'CLAUDE_EXE_COMMAND',
  maintainRepoDir: 'RESEARCH_AGENT_MAINTAIN_REPO_DIR',
  backupDir: 'RESEARCH_AGENT_BACKUP_DIR',
  origins: 'ACCESS_ALLOWED_ORIGINS',
  hosts: 'ACCESS_ALLOWED_HOSTS',
  ...PEER_ENV_KEYS,
} as const;

/** 실행 방식 키. systemd 유닛이 주는 OS 환경변수로만 읽는다(`.env` 에 적어 켜지면 다시 띄울 감시자 없이 꺼진다). */
export const RUN_MODE_KEY = 'RESEARCH_AGENT_RUN_MODE';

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
    peers: peersConfig(value),
    maintainRepoDir: value(ENV_KEYS.maintainRepoDir),
    backupDir: value(ENV_KEYS.backupDir),
    runMode: detectRunMode(osEnv, RUN_MODE_KEY),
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
