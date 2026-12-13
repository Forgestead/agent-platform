/**
 * 떠 있는 플랫폼 찾기. 제품(dev, research, video)이 뜰 때 알림 파일을 쓰고, 다른 제품은 그 파일의 주소를 불러
 * 「정말 그 제품이 떠 있는지」 확인한다. 화면의 전환 메뉴가 쓴다(떠 있지 않은 제품은 고르지 못한다).
 *
 * - 알림 파일: `<runDir>/<id>.json`. 포트는 제품마다 `.env` 로 바꿀 수 있어 기본 포트로는 찾지 못한다.
 *   파일이 없으면 떠 있지 않은 것으로 본다(기본 포트를 추측해 부르지 않는다 — 그 포트의 무관한 서버를 부르게 된다).
 * - 파일은 같은 사용자의 어떤 프로세스든 쓸 수 있다. 그래서 주소는 `http://127.0.0.1:<포트>/` 꼴만 받는다({@link peerUrl}).
 *   심어 놓은 파일로 서버가 다른 곳을 부르거나 화면이 바깥 주소로 옮겨 가지 않게 하려는 것이다.
 *   화면에 보이는 이름은 파일이 아니라 표(`PLATFORMS`)의 것을 쓴다.
 * - 환경은 직접 읽지 않는다. 옵션은 {@link peerOptionsFromEnv} 로 만들어 넘긴다.
 */
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { PLATFORMS, PLATFORM_SELF_PATH, type KnownPlatform, type PlatformId, type PlatformIdentity, type PlatformStatus } from '../api/peers.ts';
import { type EnvMap, isBlank } from '../config/env.ts';
import { log } from '../log.ts';
import { withDeadline } from './deadline.ts';
import { type LoopbackResponse, loopbackGet } from './loopback-http.ts';

export { PLATFORMS, PLATFORMS_PATH, PLATFORM_SELF_PATH } from '../api/peers.ts';
export type { KnownPlatform, PlatformId, PlatformIdentity, PlatformStatus, PlatformsResponse } from '../api/peers.ts';

/** 알림 파일을 두는 폴더를 바꾸는 환경변수 */
export const ENV_RUN_DIR = 'FORGESTEAD_RUN_DIR';
/** `off` 면 알리지도 찾지도 않는다(시험, 데모, e2e 인스턴스가 사용자의 실제 알림을 덮어쓰지 않게). */
export const ENV_PEERS = 'FORGESTEAD_PEERS';
/** 확인 호출의 기본 제한 시간. 이 PC 안의 호출이라 짧게 둔다. */
export const PROBE_TIMEOUT_MS = 700;

/** 알림 파일의 상한. 정상 파일은 200바이트 안팎이다. */
const ANNOUNCEMENT_MAX_BYTES = 4096;
const OFF = new Set(['off', 'false', 'no', '0']);
/** 받는 주소는 이 꼴 하나다. URL 해석기를 거치지 않는다(`127.1`, `2130706433` 같은 다른 표기를 받지 않으려고). */
const PEER_URL = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/$/;
const VERSION = /^[0-9A-Za-z.+-]{1,40}$/;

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
  /** 확인 호출의 제한 시간(기본 {@link PROBE_TIMEOUT_MS}) */
  readonly timeoutMs?: number;
  readonly get?: PeerGet;
}

/** 알림 파일의 내용 */
export interface Announcement {
  readonly id: PlatformId;
  readonly name: string;
  readonly version: string | null;
  /** `http://127.0.0.1:<포트>/` */
  readonly url: string;
  /** `url` 의 포트 */
  readonly port: number;
  readonly pid: number;
  readonly startedAt: string | null;
}

/** 기본 알림 폴더: `~/.forgestead/run` */
export function defaultRunDir(home: string = homedir()): string {
  return join(home, '.forgestead', 'run');
}

/**
 * 환경에서 옵션을 만든다. 제품은 OS 환경과 `.env` 를 합친 값을 넘긴다.
 * `FORGESTEAD_PEERS` 는 `off`, `false`, `no`, `0` 일 때만 끈다(대소문자, 앞뒤 공백 무시).
 */
export function peerOptionsFromEnv(env: EnvMap, home: string = homedir()): PeerOptions {
  const dir = env[ENV_RUN_DIR];
  const peers = env[ENV_PEERS];
  return {
    runDir: isBlank(dir) ? defaultRunDir(home) : resolve(dir.trim()),
    enabled: !(peers != null && OFF.has(peers.trim().toLowerCase())),
  };
}

function platformOf(id: string): KnownPlatform & { readonly id: PlatformId } {
  const found = PLATFORMS.find((p) => p.id === id);
  if (found === undefined) {
    throw new Error(`알 수 없는 플랫폼입니다: ${id}`);
  }
  return found;
}

/** 자기 소개. 제품이 `GET /api/platforms/self` 에서 그대로 돌려준다(로그인 없이 답해도 되는 최소 정보). */
export function platformIdentity(self: PlatformSelf): PlatformIdentity {
  return { id: self.id, name: platformOf(self.id).name, version: self.version };
}

/** 받을 수 있는 주소면 그대로, 아니면 null. `http://127.0.0.1:<1~65535>/` 꼴만 받는다. */
export function peerUrl(raw: unknown): string | null {
  return typeof raw === 'string' && portOf(raw) !== null ? raw : null;
}

function portOf(url: string): number | null {
  const match = PEER_URL.exec(url);
  return match !== null && Number(match[1]) <= 65535 ? Number(match[1]) : null;
}

function selfUrl(port: number): string {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError(`포트는 1~65535 의 정수여야 합니다: ${port}`);
  }
  return `http://127.0.0.1:${port}/`;
}

function fileOf(runDir: string, id: PlatformId): string {
  return join(runDir, `${id}.json`);
}

/**
 * 알림 파일을 읽는다. 없거나, 깨졌거나, 그 제품의 것이 아니거나, 주소가 받을 수 없는 꼴이면 null.
 * 이름은 파일의 것을 버리고 표의 것을 쓴다.
 */
export function readAnnouncement(id: PlatformId, runDir: string): Announcement | null {
  const known = platformOf(id);
  try {
    const file = fileOf(runDir, id);
    // 링크, 폴더, 이름 붙은 파이프(읽으면 멈춘다)는 읽지 않는다
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > ANNOUNCEMENT_MAX_BYTES) {
      return null;
    }
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof data !== 'object' || data === null) {
      return null;
    }
    const { id: fileId, url, pid, version, startedAt } = data as Record<string, unknown>;
    const checked = peerUrl(url);
    if (fileId !== id || checked === null || typeof pid !== 'number' || !Number.isInteger(pid)) {
      return null;
    }
    return {
      id,
      name: known.name,
      version: versionOf(version),
      url: checked,
      port: portOf(checked)!,
      pid,
      startedAt: typeof startedAt === 'string' && startedAt.length <= 40 ? startedAt : null,
    };
  } catch {
    return null;
  }
}

function versionOf(raw: unknown): string | null {
  return typeof raw === 'string' && VERSION.test(raw) ? raw : null;
}

/**
 * 이 제품이 떴다고 알린다. `listen` 으로 포트를 잡은 뒤에 부르고, 끝날 때 `close()` 를 부른다.
 *
 * - 임시 파일에 쓰고 이름을 바꾼다(읽는 쪽이 반쯤 쓴 파일을 보지 않게).
 * - `close()` 는 파일의 pid 가 이 프로세스일 때만 지운다. 같은 제품을 하나 더 띄우면 나중 것이 파일을 덮어쓰는데,
 *   먼저 뜬 것이 끝나면서 그 파일을 지우면 안 된다.
 * - 쓰지 못해도 던지지 않는다(로그만 남긴다). 전환 메뉴 때문에 제품이 뜨지 못하면 안 된다.
 * - 죽은 프로세스가 남긴 파일은 치우지 않는다. 찾는 쪽이 확인 호출로 걸러 낸다.
 */
export function announcePlatform(self: PlatformSelf, opts: PeerOptions): { close(): void } {
  const known = platformOf(self.id);
  const url = selfUrl(self.port);
  if (!opts.enabled) {
    return { close: () => {} };
  }
  const file = fileOf(opts.runDir, self.id);
  const temp = `${file}.${process.pid}.tmp`;
  const body = { id: self.id, name: known.name, version: self.version, url, pid: process.pid, startedAt: new Date().toISOString() };
  try {
    mkdirSync(opts.runDir, { recursive: true, mode: 0o700 });
    writeFileSync(temp, `${JSON.stringify(body)}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(temp, file);
  } catch (e) {
    discard(temp);
    log.warn(`플랫폼 알림 파일(${file})을 쓰지 못했습니다. 다른 플랫폼의 전환 메뉴에 보이지 않습니다: ${e instanceof Error ? e.message : String(e)}`);
    return { close: () => {} };
  }
  let closed = false;
  return {
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      if (readAnnouncement(self.id, opts.runDir)?.pid === process.pid) {
        discard(file);
      }
    },
  };
}

/** 지운다. 지우지 못해도 던지지 않는다(남은 알림 파일은 찾는 쪽이 확인 호출로 걸러 낸다). */
function discard(file: string): void {
  try {
    // Bun 의 `rmSync(force)` 는 부모가 폴더가 아닌 경로에서 던졌다(EFAULT, macOS 실측)
    rmSync(file, { force: true });
  } catch {
    // 없는 것으로 본다
  }
}

/**
 * 표의 모든 플랫폼의 상태를 돌려준다(표의 순서). 던지지 않는다.
 *
 * - 자기 자신은 확인 호출 없이 `current: true, running: true`.
 * - 다른 제품은 알림 파일의 포트로 `GET /api/platforms/self` 를 부르고, 응답의 `id` 가 그 제품일 때만 `running: true`.
 *   그 포트에 다른 것이 떠 있으면(죽은 제품이 남긴 파일) 떠 있지 않은 것으로 본다. 리다이렉트는 따르지 않는다.
 * - 확인 호출은 동시에 한다. 가장 느린 것도 제한 시간 안에 끝난다.
 */
export async function listPlatforms(self: PlatformSelf, opts: PeerOptions): Promise<PlatformStatus[]> {
  const me = platformOf(self.id);
  const own = selfUrl(self.port);
  return Promise.all(
    PLATFORMS.map(async (p): Promise<PlatformStatus> => {
      const base = { id: p.id, name: p.name, label: p.label };
      if (p.id === me.id) {
        return { ...base, current: true, running: true, url: own, version: self.version };
      }
      const down: PlatformStatus = { ...base, current: false, running: false, url: null, version: null };
      if (!opts.enabled) {
        return down;
      }
      const announced = readAnnouncement(p.id, opts.runDir);
      if (announced === null) {
        return down;
      }
      const identity = await probe(p.id, announced.port, opts);
      return identity === null ? down : { ...base, current: false, running: true, url: announced.url, version: identity.version };
    }),
  );
}

interface Probed {
  readonly version: string | null;
}

/** 그 포트에 그 제품이 떠 있으면 버전을, 아니면 null 을 돌려준다. 던지지 않고, 제한 시간 안에 끝난다. */
async function probe(id: PlatformId, port: number, opts: PeerOptions): Promise<Probed | null> {
  const get = opts.get ?? loopbackGet;
  const ask = async (signal: AbortSignal): Promise<Probed | null> => {
    const res = await get(port, PLATFORM_SELF_PATH, signal);
    // 리다이렉트(3xx)는 따르지 않으므로 여기서 걸린다
    if (res.status !== 200) {
      return null;
    }
    const data: unknown = JSON.parse(res.body);
    if (typeof data !== 'object' || data === null || (data as Record<string, unknown>).id !== id) {
      return null;
    }
    return { version: versionOf((data as Record<string, unknown>).version) };
  };
  try {
    return await withDeadline(
      opts.timeoutMs ?? PROBE_TIMEOUT_MS,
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
