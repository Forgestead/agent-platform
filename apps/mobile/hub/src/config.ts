import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { envValue, isBlank, type EnvMap } from '@forgestead/agent-core/config/env.ts';

/** 설정 키는 여기 한 곳에서 정한다. */
export const ENV_KEYS = {
  port: 'MOBILE_HUB_PORT',
  listen: 'MOBILE_HUB_LISTEN',
  dir: 'MOBILE_HUB_DIR',
  tlsCert: 'MOBILE_HUB_TLS_CERT',
  tlsKey: 'MOBILE_HUB_TLS_KEY',
  push: 'MOBILE_HUB_PUSH',
  allowedOrigins: 'ACCESS_ALLOWED_ORIGINS',
  allowedHosts: 'ACCESS_ALLOWED_HOSTS',
} as const;

export const DEFAULT_PORT = 8800;
/** 밖 리스너의 기본: 이 PC 에만 붙고, `tailscale serve` 가 HTTPS 로 여기에 잇는다 */
export const DEFAULT_LISTEN: ExternalListen = { host: '127.0.0.1', port: 8801 };

export interface ExternalListen {
  readonly host: string;
  readonly port: number;
}

export interface HubConfig {
  readonly port: number;
  /** 밖 리스너(웹앱과 기기 API). null 이면 열지 않는다. */
  readonly listen: ExternalListen | null;
  /** 기기 목록을 두는 폴더(절대 경로) */
  readonly dir: string;
  readonly tls: { readonly cert: string; readonly key: string } | null;
  /** 폰 알림(기본 켬, `off` 로 끈다) */
  readonly push: boolean;
  readonly allowedOrigins: string | undefined;
  readonly allowedHosts: string | undefined;
}

/** 설정 오류(기동을 멈춘다) */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** OS 환경과 `.env` 를 합쳐 읽는다(OS 환경이 먼저). */
export function loadConfig(osEnv: EnvMap, fileEnv: ReadonlyMap<string, string>, home: string = homedir()): HubConfig {
  const get = (key: string): string | undefined => {
    const v = envValue(osEnv, fileEnv, key);
    return isBlank(v) ? undefined : v.trim();
  };
  const cert = get(ENV_KEYS.tlsCert);
  const key = get(ENV_KEYS.tlsKey);
  if ((cert === undefined) !== (key === undefined)) {
    throw new ConfigError(`${ENV_KEYS.tlsCert} 와 ${ENV_KEYS.tlsKey} 는 함께 정해야 합니다.`);
  }
  return {
    port: portOf(get(ENV_KEYS.port), ENV_KEYS.port) ?? DEFAULT_PORT,
    listen: parseListen(get(ENV_KEYS.listen)),
    dir: dirOf(get(ENV_KEYS.dir), home),
    tls: cert !== undefined && key !== undefined ? { cert, key } : null,
    push: pushOf(get(ENV_KEYS.push)),
    allowedOrigins: get(ENV_KEYS.allowedOrigins),
    allowedHosts: get(ENV_KEYS.allowedHosts),
  };
}

/** `호스트:포트` 또는 `[IPv6]:포트`. 비면 기본값, `off` 면 null. */
export function parseListen(raw: string | undefined): ExternalListen | null {
  if (raw === undefined) {
    return DEFAULT_LISTEN;
  }
  if (raw.toLowerCase() === 'off') {
    return null;
  }
  const m = /^(?:\[([0-9A-Fa-f:.]+)\]|([^:\s[\]]+)):(\d{1,5})$/.exec(raw);
  if (m === null) {
    throw new ConfigError(`${ENV_KEYS.listen} 는 "주소:포트" 꼴이어야 합니다(예 100.64.1.2:8801).`);
  }
  return { host: m[1] ?? m[2]!, port: portOf(m[3], ENV_KEYS.listen)! };
}

function pushOf(raw: string | undefined): boolean {
  if (raw === undefined || ['on', 'true', '1'].includes(raw.toLowerCase())) {
    return true;
  }
  if (['off', 'false', '0'].includes(raw.toLowerCase())) {
    return false;
  }
  throw new ConfigError(`${ENV_KEYS.push} 는 on 또는 off 여야 합니다.`);
}

function portOf(raw: string | undefined, key: string): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new ConfigError(`${key} 의 포트는 1~65535 의 정수여야 합니다.`);
  }
  return n;
}

function dirOf(raw: string | undefined, home: string): string {
  const fallback = join(home, '.forgestead', 'hub');
  if (raw === undefined) {
    return fallback;
  }
  const expanded = raw === '~' ? home : raw.startsWith('~/') || raw.startsWith('~\\') ? join(home, raw.slice(2)) : raw;
  if (!isAbsolute(expanded)) {
    throw new ConfigError(`${ENV_KEYS.dir} 는 절대 경로여야 합니다.`);
  }
  return resolve(expanded);
}

/**
 * 밖 리스너 주소에 대한 경고. TLS 가 없고 Tailscale(100.64.0.0/10)이나 이 PC 가 아닌 주소면 평문이 망에 흐른다고 알린다.
 */
export function externalWarning(listen: ExternalListen | null, tls: boolean): string | null {
  if (listen === null || tls) {
    return null;
  }
  if (isTailscale(listen.host) || isLoopback(listen.host)) {
    return null;
  }
  return '밖 리스너가 암호화 없이(HTTP) 열려 있습니다. 같은 망의 다른 기기가 응답 내용을 볼 수 있습니다. MOBILE_HUB_LISTEN 을 비워 이 PC 에만 붙이고 Tailscale 로 연결하거나, TLS 인증서를 정하세요.';
}

export function isLoopback(host: string): boolean {
  return ['127.0.0.1', '::1', 'localhost'].includes(host);
}

export function isTailscale(host: string): boolean {
  const m = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m === null) {
    return false;
  }
  const second = Number(m[1]);
  return second >= 64 && second <= 127 && Number(m[2]) <= 255 && Number(m[3]) <= 255;
}

/** 밖 리스너가 붙은 주소 */
export function externalUrl(listen: ExternalListen | null, tls: boolean): string | null {
  if (listen === null) {
    return null;
  }
  const host = listen.host.includes(':') ? `[${listen.host}]` : listen.host;
  return `${tls ? 'https' : 'http'}://${host}:${listen.port}`;
}
