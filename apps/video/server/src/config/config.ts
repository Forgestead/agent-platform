import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { type EnvMap, envValue, isBlank } from '@forgestead/agent-core/config/env.ts';
import { type AccessConfig, accessConfig } from '@forgestead/agent-core/http/access-control.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { registerSecretKeys } from '@forgestead/agent-core/platform/child-env.ts';
import type { PeerOptions } from '@forgestead/agent-core/platform/peers.ts';
import { detectRunMode, type RunMode } from '@forgestead/agent-core/platform/run-mode.ts';

import { APP_VERSION, DEFAULT_PORT } from '../app-info.ts';
import { DEFAULT_GOOGLE_VOICE } from '../render/google-tts.ts';
import { PEER_ENV_KEYS, peersConfig } from './peers.ts';

/** 프로젝트 폴더들이 놓이는 곳(홈 기준). */
export const PROJECTS_DIR = 'projects';

/**
 * 설정 키(`.env`, OS 환경변수). 제품 키는 `VIDEO_AGENT_*`(dev `DEV_AGENT_*`, research `RESEARCH_AGENT_*` 와 같은 꼴).
 * 플랫폼 찾기의 둘(`FORGESTEAD_RUN_DIR`, `FORGESTEAD_PEERS`)은 세 제품이 같이 쓴다(`peers.ts`).
 */
export const ENV_KEYS = {
  port: 'VIDEO_AGENT_PORT',
  model: 'VIDEO_AGENT_MODEL',
  effort: 'VIDEO_AGENT_EFFORT',
  claudeExecutable: 'CLAUDE_EXE_COMMAND',
  maintainRepoDir: 'VIDEO_AGENT_MAINTAIN_REPO_DIR',
  browser: 'VIDEO_AGENT_BROWSER',
  ffmpeg: 'VIDEO_AGENT_FFMPEG',
  googleTtsKey: 'VIDEO_AGENT_GOOGLE_TTS_KEY',
  ttsVoice: 'VIDEO_AGENT_TTS_VOICE',
  ttsRate: 'VIDEO_AGENT_TTS_RATE',
  googleClientId: 'VIDEO_AGENT_GOOGLE_CLIENT_ID',
  googleClientSecret: 'VIDEO_AGENT_GOOGLE_CLIENT_SECRET',
  origins: 'ACCESS_ALLOWED_ORIGINS',
  hosts: 'ACCESS_ALLOWED_HOSTS',
  ...PEER_ENV_KEYS,
} as const;

/** 실행 방식 키. systemd 유닛이 주는 OS 환경변수로만 읽는다(`.env` 에 적어 켜지면 다시 띄울 감시자 없이 꺼진다). */
export const RUN_MODE_KEY = 'VIDEO_AGENT_RUN_MODE';

/**
 * 0.2.0 에서 이름을 바꾼 옛 키 -> 지금 키. 0.3.x 까지는 지금 키가 비었으면 옛 키 값을 읽었고, 0.4.0 부터는 읽지 않는다.
 * 옛 키에 값이 남아 있으면 기동할 때 경고만 한다(설정은 지금 키와 기본값으로만 정해진다).
 */
export const RETIRED_KEYS: Readonly<Record<string, string>> = {
  VIDEO_PORT: ENV_KEYS.port,
  VIDEO_MODEL: ENV_KEYS.model,
  VIDEO_EFFORT: ENV_KEYS.effort,
};

/** 값이 남아 있는 옛 키 하나. `replaced` 면 지금 키에도 값이 있다(옛 줄만 지우면 된다). */
export interface RetiredKeyUse {
  readonly old: string;
  readonly now: string;
  readonly replaced: boolean;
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
  /** 강의 영상 렌더링의 브라우저(Chrome) 실행 파일. null 이면 스스로 찾는다(`render/tools-locate.ts`). */
  readonly browser: string | null;
  /** 강의 영상 렌더링의 ffmpeg. null 이면 PATH 에서 찾는다. */
  readonly ffmpeg: string | null;
  /** 강의 영상 음성. 키가 없으면 소리 없는 영상(읽는 시간만큼의 정적)을 만든다. */
  readonly tts: TtsConfig;
  /** 유튜브 올리기의 OAuth 클라이언트(데스크톱 앱). 둘 중 하나라도 없으면 null(연결 단추가 안내만 한다). */
  readonly youtube: YouTubeConfig | null;
  readonly access: AccessConfig;
  /** 떠 있는 플랫폼 찾기(알림 폴더, 켬/끔). 위 막대 「플랫폼 전환」 메뉴가 쓴다. */
  readonly peers: PeerOptions;
  /** 「플랫폼 관리」 창이 고칠 소스 저장소. null 이면 홈과 그 위 폴더에서 찾는다. */
  readonly maintainRepoDir: string | null;
  /** 실행 방식. `systemd` 면 화면의 「재시작」을 받는다(종료 코드 10 이면 다시 띄운다). */
  readonly runMode: RunMode;
  /** 화면 빌드가 놓인 정적 파일 폴더(`server/static`). 없으면 null(API 만 돈다). */
  readonly staticDir: string | null;
  readonly version: string;
}

/**
 * 설정을 읽는다. OS 환경변수가 먼저, 그다음 홈의 `.env`(core `readEnvFile` 로 읽은 맵).
 * 모든 키에 기본값이 있어 `.env` 가 비어 있어도 뜬다. 옛 키(`RETIRED_KEYS`)는 읽지 않고, 값이 남은 옛 키마다
 * 경고 한 줄만 남긴다(값은 찍지 않는다).
 */
export function loadConfig(osEnv: EnvMap, fileEnv: ReadonlyMap<string, string>, home: string): AppConfig {
  const get = (key: string): string | null => {
    const v = envValue(osEnv, fileEnv, key);
    return isBlank(v) ? null : v.trim();
  };
  for (const line of retiredKeyWarnings(retiredKeyUses(osEnv, fileEnv))) {
    log.warn(line);
  }
  return {
    home,
    port: portOf(get(ENV_KEYS.port), ENV_KEYS.port),
    projectsDir: join(home, PROJECTS_DIR),
    model: get(ENV_KEYS.model),
    effort: get(ENV_KEYS.effort),
    claudeExecutable: get(ENV_KEYS.claudeExecutable),
    browser: get(ENV_KEYS.browser),
    ffmpeg: get(ENV_KEYS.ffmpeg),
    tts: ttsConfig(get),
    youtube: youtubeConfig(get),
    access: accessConfig(get(ENV_KEYS.origins) ?? undefined, get(ENV_KEYS.hosts) ?? undefined),
    peers: peersConfig(get),
    maintainRepoDir: get(ENV_KEYS.maintainRepoDir),
    runMode: detectRunMode(osEnv, RUN_MODE_KEY),
    staticDir: findStaticDir(),
    version: APP_VERSION,
  };
}

/**
 * 값이 남아 있는 옛 키들(OS 환경변수와 `.env`). 값이 빈 옛 키(0.1.0 틀을 그대로 둔 `.env`)는 넣지 않는다.
 */
export function retiredKeyUses(osEnv: EnvMap, fileEnv: ReadonlyMap<string, string>): RetiredKeyUse[] {
  return Object.entries(RETIRED_KEYS)
    .filter(([old]) => !isBlank(envValue(osEnv, fileEnv, old)))
    .map(([old, now]) => ({ old, now, replaced: !isBlank(envValue(osEnv, fileEnv, now)) }));
}

/** 옛 키마다 경고 한 줄. 값은 찍지 않는다(모델 이름 같은 설정도 로그에 남기지 않는다). */
export function retiredKeyWarnings(uses: readonly RetiredKeyUse[]): string[] {
  return uses.map((u) =>
    u.replaced
      ? `옛 설정 키 ${u.old} 는 0.4.0 부터 읽지 않습니다. ${u.now} 에 값이 있으니 옛 줄을 지우세요(OS 환경변수면 그 변수).`
      : `옛 설정 키 ${u.old} 는 0.4.0 부터 읽지 않습니다. ${u.now} 로 바꾸세요(지금은 기본값으로 돕니다).`,
  );
}

/** 음성 설정. 키는 비밀이라 자식 프로세스 환경에서 뺀다(core `registerSecretKeys`). */
export interface TtsConfig {
  readonly googleKey: string | null;
  readonly voice: string;
  readonly rate: number;
}

/** 유튜브 OAuth 클라이언트(사용자 본인의 Google Cloud 프로젝트, 데스크톱 앱 종류). */
export interface YouTubeConfig {
  readonly clientId: string;
  readonly clientSecret: string;
}

registerSecretKeys(ENV_KEYS.googleTtsKey, ENV_KEYS.googleClientSecret);

function youtubeConfig(get: (key: string) => string | null): YouTubeConfig | null {
  const clientId = get(ENV_KEYS.googleClientId);
  const clientSecret = get(ENV_KEYS.googleClientSecret);
  return clientId === null || clientSecret === null ? null : { clientId, clientSecret };
}

function ttsConfig(get: (key: string) => string | null): TtsConfig {
  const raw = get(ENV_KEYS.ttsRate);
  let rate = 1;
  if (raw !== null) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0.25 && n <= 4) {
      rate = n;
    } else {
      log.warn(`${ENV_KEYS.ttsRate} 값(${raw})이 0.25~4 가 아니어서 1 을 씁니다.`);
    }
  }
  return { googleKey: get(ENV_KEYS.googleTtsKey), voice: get(ENV_KEYS.ttsVoice) ?? DEFAULT_GOOGLE_VOICE, rate };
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
