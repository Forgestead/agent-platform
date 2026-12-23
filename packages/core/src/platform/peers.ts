/**
 * 떠 있는 플랫폼 찾기. 제품(dev, research, video)이 뜰 때 알림 파일을 쓰고, 다른 제품은 그 파일의 포트를 불러
 * 「정말 그 제품이 떠 있는지」 확인한다. 화면의 전환 메뉴가 쓴다(떠 있지 않은 제품은 고르지 못한다).
 *
 * - 알림 파일: `<runDir>/<id>.json`(`platform/peer-file.ts`). 포트는 제품마다 `.env` 로 바꿀 수 있어 기본 포트로는 찾지 못한다.
 *   파일이 없으면 떠 있지 않은 것으로 본다(기본 포트를 추측해 부르지 않는다 — 그 포트의 무관한 서버를 부르게 된다).
 * - 떠 있다고 보는 조건: 알림의 pid 가 살아 있고, 그 포트의 `GET /api/platforms/self?nonce=…` 가 200 이고 `id` 가 그 제품이다.
 *   알림에 증명 표시(`proof`)가 있으면 답의 증명이 알림의 토큰으로 맞아야 한다(`platform/peer-proof.ts`).
 *   표시가 없는 알림(0.1.2 제품이 쓴 것)은 예전처럼 id 만 본다. 섞인 판에서 옛 제품이 꺼짐으로 보이지 않게 하려는 것이다.
 * - 잘못된 `self`(표에 없는 id, 범위 밖 포트)는 던진다. 파일과 네트워크의 실패는 던지지 않는다.
 * - 환경은 직접 읽지 않는다. 옵션은 {@link peerOptionsFromEnv} 로 만들어 넘긴다.
 */
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

import { type PlatformId, type PlatformIdentity, PLATFORMS, type PlatformStatus } from '../api/peers.ts';
import { type EnvMap, isBlank } from '../config/env.ts';
import { log } from '../log.ts';
import { withDeadline } from './deadline.ts';
import { loopbackGet, type LoopbackResponse } from './loopback-http.ts';
import {
  type Announcement,
  announcementFile,
  discard,
  knownPlatform,
  newToken,
  pidAlive,
  readAnnouncement,
  runDirUsable,
  versionOf,
  writeFileAtomic,
} from './peer-file.ts';
import { newNonce, PROOF_SCHEME, proofMatches, proofOf, selfProbePath } from './peer-proof.ts';

export type { KnownPlatform, PlatformId, PlatformIdentity, PlatformsResponse, PlatformStatus } from '../api/peers.ts';
export { PLATFORM_SELF_PATH, PLATFORMS, PLATFORMS_PATH } from '../api/peers.ts';
export type { Announcement } from './peer-file.ts';
export { peerUrl, readAnnouncement } from './peer-file.ts';

/** 알림 파일을 두는 폴더를 바꾸는 환경변수(절대 경로, 앞의 `~/` 는 홈) */
export const ENV_RUN_DIR = 'FORGESTEAD_RUN_DIR';
/** `off` 면 알리지도 찾지도 않는다(시험, 데모, e2e 인스턴스가 사용자의 실제 알림을 덮어쓰지 않게). */
export const ENV_PEERS = 'FORGESTEAD_PEERS';
/** 확인 호출의 기본 제한 시간. 이 PC 안의 호출이라 짧게 둔다. */
export const PROBE_TIMEOUT_MS = 700;

const OFF = new Set(['off', 'false', 'no', '0']);

/** 이 프로세스가 띄운 제품. `port` 는 실제로 연 포트(`listen` 이 돌려준 것)다. */
export interface PlatformSelf {
  readonly id: PlatformId;
  readonly version: string;
  readonly port: number;
}

/**
 * 확인 호출(시험에서 바꿔 넣는다). 기본은 `loopbackGet` 이다: 포트와 경로만 받아 늘 127.0.0.1 로 붙고,
 * 프록시 환경변수를 타지 않고, 리다이렉트를 따르지 않는다. `fetch` 로 바꿔 넣지 않는다(`platform/loopback-http.ts`).
 */
export type PeerGet = (port: number, path: string, signal: AbortSignal) => Promise<LoopbackResponse>;

export interface PeerOptions {
  /** 알림 파일을 두는 폴더(절대 경로) */
  readonly runDir: string;
  /** false 면 알리지도 찾지도 않는다. */
  readonly enabled: boolean;
  /** 확인 호출의 제한 시간. 양의 유한한 수가 아니면 기본값({@link PROBE_TIMEOUT_MS})을 쓴다. */
  readonly timeoutMs?: number;
  readonly get?: PeerGet;
}

/** `announcePlatform` 이 돌려주는 것 */
export interface AnnounceHandle {
  /** 끝날 때 부른다. 이 프로세스가 쓴 알림만 지운다. 여러 번 불러도 된다. */
  close(): void;
  /** 알림 파일에 이 프로세스가 적혔으면 true. 꺼져 있거나, 같은 제품이 이미 떠 있거나, 쓰지 못했으면 false. 거부되지 않는다. */
  readonly written: Promise<boolean>;
}

/** 기본 알림 폴더: `~/.forgestead/run` */
export function defaultRunDir(home: string = homedir()): string {
  return join(home, '.forgestead', 'run');
}

/**
 * 환경에서 옵션을 만든다. 제품은 OS 환경과 `.env` 를 합친 값을 넘긴다.
 * - `FORGESTEAD_RUN_DIR`: 절대 경로. 앞의 `~/` 는 홈으로 푼다. 그래도 절대 경로가 아니면 경고하고 기본 폴더를 쓴다
 *   (상대 경로는 제품마다 띄운 폴더가 달라 서로 다른 곳을 본다).
 * - `FORGESTEAD_PEERS`: `off`, `false`, `no`, `0` 일 때만 끈다(대소문자, 앞뒤 공백 무시).
 */
export function peerOptionsFromEnv(env: EnvMap, home: string = homedir()): PeerOptions {
  const peers = env[ENV_PEERS];
  return {
    runDir: runDirOf(env[ENV_RUN_DIR], home),
    enabled: !(peers != null && OFF.has(peers.trim().toLowerCase())),
  };
}

function runDirOf(raw: string | undefined, home: string): string {
  if (isBlank(raw)) {
    return defaultRunDir(home);
  }
  const text = raw.trim();
  const expanded = text === '~' ? home : text.startsWith('~/') || text.startsWith('~\\') ? join(home, text.slice(2)) : text;
  if (!isAbsolute(expanded)) {
    log.warn(`${ENV_RUN_DIR} 는 절대 경로여야 합니다(받은 값: ${text}). 기본 폴더 ${defaultRunDir(home)} 를 씁니다.`);
    return defaultRunDir(home);
  }
  return resolve(expanded);
}

/** `self` 를 확인하고 자기 주소를 돌려준다. 표에 없는 id, 범위 밖 포트는 던진다. */
function selfUrl(self: PlatformSelf): string {
  knownPlatform(self.id);
  if (!Number.isInteger(self.port) || self.port < 1 || self.port > 65535) {
    throw new RangeError(`포트는 1~65535 의 정수여야 합니다: ${self.port}`);
  }
  return `http://127.0.0.1:${self.port}/`;
}

/** 자기 소개. 제품이 `GET /api/platforms/self` 에서 그대로 돌려준다(로그인 없이 답해도 되는 최소 정보). 잘못된 `self` 는 던진다. */
export function platformIdentity(self: PlatformSelf): PlatformIdentity {
  selfUrl(self);
  return { id: self.id, name: knownPlatform(self.id).name, version: self.version };
}

/**
 * 확인 호출(`GET /api/platforms/self?nonce=…`)에 돌려줄 자기 소개. `http/peer-routes.ts` 가 쓴다.
 *
 * - `nonce` 가 없으면 {@link platformIdentity} 그대로다(0.1.2 가 묻는 호출).
 * - 있으면 이 프로세스가 쓴 알림(파일의 pid 가 이 프로세스이고 포트가 `self.port`)의 토큰으로 증명을 `proof` 에 더한다.
 *   알림을 쓰지 않았으면(꺼짐, 먼저 뜬 같은 제품이 있음, 아직 쓰기 전, 끝남) 증명 없이 준다. 찾는 쪽은 그 답을 받지 않는다.
 * - `nonce` 의 꼴은 부르는 쪽이 `isNonce` 로 먼저 거른다. 틀린 꼴이면 던진다. 토큰은 돌려주지 않는다.
 */
export function selfIdentity(self: PlatformSelf, opts: PeerOptions, nonce?: string): PlatformIdentity {
  const identity = platformIdentity(self);
  if (nonce === undefined) {
    return identity;
  }
  // 알림이 없어도 틀린 nonce 는 던진다(라우트가 거르지 못한 것을 감추지 않게)
  selfProbePath(nonce);
  const mine = opts.enabled ? readAnnouncement(self.id, opts.runDir) : null;
  if (mine === null || mine.pid !== process.pid || mine.port !== self.port || mine.token === null) {
    return identity;
  }
  return { ...identity, proof: proofOf(mine.token, self.id, self.port, nonce) };
}

/**
 * 이 제품이 떴다고 알린다. `listen` 으로 포트를 잡은 뒤에 부르고, 끝날 때 `close()` 를 부른다.
 * 바로 돌아오고 쓰기는 뒤에서 한다(`written` 으로 결과를 안다).
 *
 * - 같은 제품이 이미 떠 있으면(알림의 pid 가 살아 있고, 다른 포트이고, 그 포트가 같은 id 로 답한다) 덮어쓰지 않는다.
 *   먼저 뜬 것이 메뉴에 남는다. 나중 것은 다시 띄울 때까지 보이지 않는다(먼저 것이 끝나도 그렇다).
 *   그 밖의 알림(죽은 제품이 남긴 것, 자기 포트를 가리키는 것)은 덮어쓴다.
 * - `close()` 는 파일의 pid 와 토큰이 이 알림의 것일 때만 지운다. 쓰기 전에 불렸으면 쓰지 않거나 쓴 것을 지운다.
 * - 쓰지 못해도 던지지 않는다(로그만 남긴다). 전환 메뉴 때문에 제품이 뜨지 못하면 안 된다.
 * - 죽은 프로세스가 남긴 남의 파일은 치우지 않는다. 찾는 쪽이 pid 와 확인 호출로 걸러 낸다.
 */
export function announcePlatform(self: PlatformSelf, opts: PeerOptions): AnnounceHandle {
  const url = selfUrl(self);
  if (!opts.enabled) {
    return { close: () => {}, written: Promise.resolve(false) };
  }
  const known = knownPlatform(self.id);
  const file = announcementFile(opts.runDir, self.id);
  let closed = false;
  let token: string | null = null;

  const remove = (): void => {
    if (token === null) {
      return;
    }
    const now = readAnnouncement(self.id, opts.runDir);
    if (now !== null && now.pid === process.pid && now.token === token) {
      discard(file);
    }
    token = null;
  };

  const write = async (): Promise<boolean> => {
    mkdirSync(opts.runDir, { recursive: true, mode: 0o700 });
    if (!runDirUsable(opts.runDir)) {
      return false;
    }
    const other = readAnnouncement(self.id, opts.runDir);
    if (other !== null && other.port !== self.port && pidAlive(other.pid) && (await probe(other, opts)) !== null) {
      log.warn(
        `${known.name} 이 이미 떠 있어(${other.url}) 이 인스턴스(${url})는 알리지 않습니다. 다른 플랫폼의 전환 메뉴에는 먼저 뜬 것이 보입니다.`,
      );
      return false;
    }
    if (closed) {
      return false;
    }
    const mine = newToken();
    // proof: 확인 호출에 이 토큰으로 만든 증명을 붙여 답한다는 표시(찾는 쪽은 증명 없는 답을 받지 않는다)
    const body = {
      id: self.id,
      name: known.name,
      version: self.version,
      url,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      token: mine,
      proof: PROOF_SCHEME,
    };
    await writeFileAtomic(file, `${JSON.stringify(body)}\n`);
    token = mine;
    if (closed) {
      remove();
      return false;
    }
    return true;
  };

  return {
    written: write().catch((e: unknown) => {
      log.warn(
        `플랫폼 알림 파일(${file})을 쓰지 못했습니다. 다른 플랫폼의 전환 메뉴에 보이지 않습니다: ${e instanceof Error ? e.message : String(e)}`,
      );
      return false;
    }),
    close: () => {
      closed = true;
      remove();
    },
  };
}

/**
 * 표의 모든 플랫폼의 상태를 돌려준다(표의 순서). 잘못된 `self` 는 거부된다. 파일과 네트워크의 실패로는 거부되지 않는다.
 *
 * - 자기 자신은 확인 호출 없이 `current: true, running: true`.
 * - 다른 제품은 알림 파일이 있고 그 pid 가 살아 있을 때만 그 포트로 `GET /api/platforms/self?nonce=…` 를 부르고,
 *   응답의 `id` 가 그 제품일 때만 `running: true`. 죽은 제품이 남긴 파일의 포트에 다른 것이 떠 있어도 떠 있지 않은 것으로 본다.
 * - 알림에 증명 표시가 있으면 응답의 `proof` 가 알림의 토큰으로 맞아야 한다. pid 가 다른 프로세스로 다시 쓰여 살아 있어
 *   보여도, 그 포트에서 id 만 맞춰 답하는 프로그램은 떠 있지 않은 것으로 본다. 표시가 있는데 토큰이 없으면 부르지 않는다.
 * - 확인 호출은 동시에 한다. 가장 느린 것도 제한 시간 안에 끝난다.
 */
export async function listPlatforms(self: PlatformSelf, opts: PeerOptions): Promise<PlatformStatus[]> {
  const own = selfUrl(self);
  return Promise.all(
    PLATFORMS.map(async (p): Promise<PlatformStatus> => {
      const base = { id: p.id, name: p.name, label: p.label };
      if (p.id === self.id) {
        return { ...base, current: true, running: true, url: own, port: self.port, version: self.version };
      }
      const down: PlatformStatus = { ...base, current: false, running: false, url: null, port: null, version: null };
      if (!opts.enabled) {
        return down;
      }
      const announced = readAnnouncement(p.id, opts.runDir);
      if (announced === null || !pidAlive(announced.pid)) {
        return down;
      }
      const identity = await probe(announced, opts);
      return identity === null
        ? down
        : { ...base, current: false, running: true, url: announced.url, port: announced.port, version: identity.version };
    }),
  );
}

/** 떠 있는 것이 확인된 플랫폼 하나 */
export interface RunningPlatform {
  readonly port: number;
  readonly pid: number;
  readonly version: string | null;
}

/** 플랫폼 하나가 떠 있으면 그 자리를, 아니면 null. 확인하는 방법은 {@link listPlatforms} 와 같다. 통합 틀이 쓴다. */
export async function findPlatform(id: PlatformId, opts: PeerOptions): Promise<RunningPlatform | null> {
  const announced = opts.enabled ? readAnnouncement(id, opts.runDir) : null;
  if (announced === null || !pidAlive(announced.pid)) {
    return null;
  }
  const identity = await probe(announced, opts);
  return identity === null ? null : { port: announced.port, pid: announced.pid, version: identity.version };
}

interface Probed {
  readonly version: string | null;
}

/**
 * 알림의 포트에 그 제품이 떠 있으면 버전을, 아니면 null 을 돌려준다. 던지지 않고, 제한 시간 안에 끝난다.
 * 알림에 증명 표시가 있으면 이번 nonce 로 만든 증명이 알림의 토큰으로 맞을 때만 떠 있다고 본다(시간 상수 비교).
 */
async function probe(note: Announcement, opts: PeerOptions): Promise<Probed | null> {
  if (note.proof && note.token === null) {
    // 증명을 확인할 열쇠가 없다. 부르지 않는다(표시 없는 옛 알림처럼 다루면 행세를 막지 못한다)
    return null;
  }
  const get = opts.get ?? loopbackGet;
  const timeoutMs =
    opts.timeoutMs !== undefined && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : PROBE_TIMEOUT_MS;
  const nonce = newNonce();
  const ask = async (signal: AbortSignal): Promise<Probed | null> => {
    const res = await get(note.port, selfProbePath(nonce), signal);
    // 리다이렉트(3xx)는 따르지 않으므로 여기서 걸린다
    if (res.status !== 200) {
      return null;
    }
    const data: unknown = JSON.parse(res.body);
    if (typeof data !== 'object' || data === null) {
      return null;
    }
    const answer = data as Record<string, unknown>;
    if (answer.id !== note.id) {
      return null;
    }
    if (note.proof && !proofMatches(note.token!, note.id, note.port, nonce, answer.proof)) {
      return null;
    }
    return { version: versionOf(answer.version) };
  };
  try {
    return await withDeadline(
      timeoutMs,
      (signal) =>
        // 신호를 듣지 않는 구현이어도 제한 시간에 끝나게, 신호와 함께 기다린다
        new Promise<Probed | null>((done) => {
          const stop = (): void => done(null);
          signal.addEventListener('abort', stop, { once: true });
          ask(signal)
            .then(done, stop)
            .finally(() => signal.removeEventListener('abort', stop));
        }),
    );
  } catch {
    return null;
  }
}
