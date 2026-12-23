/**
 * 떠 있는 플랫폼의 알림 파일(`<runDir>/<id>.json`)을 읽고 쓴다. 네트워크는 쓰지 않는다(`platform/peers.ts` 가 한다).
 *
 * 알림 폴더는 같은 사용자의 어떤 프로세스든 쓸 수 있고, 잘못 만든 폴더면 다른 사용자도 쓸 수 있다. 그래서
 * - 폴더는 진짜 폴더(링크 아님)이고, POSIX 에서는 내 것이고 그룹과 남이 쓸 수 없을 때만 쓴다({@link runDirUsable}).
 * - 파일은 링크를 따라가지 않고 열어, 보통 파일이고 상한 이하일 때만 읽는다.
 * - 주소는 `http://127.0.0.1:<포트>/` 꼴만 받고({@link peerUrl}), 그 밖의 값도 꼴이 맞는 것만 내보낸다.
 */
import { randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { type KnownPlatform, type PlatformId, PLATFORMS } from '../api/peers.ts';
import { log } from '../log.ts';
import { sleep } from './sleep.ts';

/** 알림 파일의 상한. 정상 파일은 250바이트 안팎이다. */
export const ANNOUNCEMENT_MAX_BYTES = 4096;
/** 이름 바꾸기가 잠금으로 실패했을 때 다시 하는 횟수와 간격 */
export const RENAME_RETRIES = 3;
export const RENAME_RETRY_MS = 50;

/** 받는 주소는 이 꼴 하나다. URL 해석기를 거치지 않는다(`127.1`, `2130706433` 같은 다른 표기를 받지 않으려고). */
const PEER_URL = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/$/;
const VERSION = /^[0-9A-Za-z.+-]{1,40}$/;
const STARTED_AT = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;
const TOKEN = /^[0-9a-f]{32}$/;
/** 백신이나 색인이 파일을 잠깐 잡고 있을 때 Windows 의 이름 바꾸기가 내는 오류 */
const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);
const PID_MAX = 0x7fffffff;

/** 알림 파일의 내용. 꼴이 맞지 않는 값은 null 이다. */
export interface Announcement {
  readonly id: PlatformId;
  /** 표(`PLATFORMS`)의 이름. 파일의 이름은 버린다. */
  readonly name: string;
  readonly version: string | null;
  /** `http://127.0.0.1:<포트>/` */
  readonly url: string;
  /** `url` 의 포트 */
  readonly port: number;
  readonly pid: number;
  /** 뜬 시각(ISO, UTC) */
  readonly startedAt: string | null;
  /** 쓴 프로세스가 자기 알림을 알아보는 값. 확인 호출 증명의 열쇠이기도 하다(`platform/peer-proof.ts`). */
  readonly token: string | null;
  /**
   * 증명 표시: 파일에 `proof` 칸이 있다(값과 무관, 이 칸은 boolean 이다). 0.1.3 부터 쓰는 제품은 그 칸에 방식 이름
   * (`PROOF_SCHEME`)을 적고, 확인 호출에 증명을 붙여 답한다. 응답의 `proof`(HMAC 16진수)와 다른 것이다(`peer-proof.ts` 머리 주석).
   * true 면 찾는 쪽은 맞는 증명이 온 답만 받는다. false 면 0.1.2 가 쓴 파일로 보고 예전처럼 id 만 본다.
   */
  readonly proof: boolean;
}

export function knownPlatform(id: string): KnownPlatform & { readonly id: PlatformId } {
  const found = PLATFORMS.find((p) => p.id === id);
  if (found === undefined) {
    throw new Error(`알 수 없는 플랫폼입니다: ${id}`);
  }
  return found;
}

/** 받을 수 있는 주소면 그대로, 아니면 null. `http://127.0.0.1:<1~65535>/` 꼴만 받는다. */
export function peerUrl(raw: unknown): string | null {
  return typeof raw === 'string' && portOf(raw) !== null ? raw : null;
}

function portOf(url: string): number | null {
  const match = PEER_URL.exec(url);
  return match !== null && Number(match[1]) <= 65535 ? Number(match[1]) : null;
}

export function versionOf(raw: unknown): string | null {
  return typeof raw === 'string' && VERSION.test(raw) ? raw : null;
}

export function newToken(): string {
  return randomBytes(16).toString('hex');
}

/** {@link newToken} 이 만드는 꼴(16진수 소문자 32자)인가 */
export function isToken(raw: unknown): raw is string {
  return typeof raw === 'string' && TOKEN.test(raw);
}

export function announcementFile(runDir: string, id: PlatformId): string {
  return join(runDir, `${id}.json`);
}

/** 그 pid 의 프로세스가 있는가. 신호를 보낼 권한이 없는 것(EPERM)도 있는 것이다. */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid < 1 || pid > PID_MAX) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === 'EPERM';
  }
}

const warned = new Set<string>();

function refuse(runDir: string, why: string): false {
  // 찾을 때마다 부르므로 폴더마다 한 번만 알린다
  if (!warned.has(runDir)) {
    warned.add(runDir);
    log.warn(`플랫폼 알림 폴더(${runDir})를 쓰지 않습니다: ${why}. 이 폴더로는 알리지도 찾지도 않습니다.`);
  }
  return false;
}

/**
 * 알림 폴더를 믿을 수 있는가. 없으면 false(조용히), 있는데 아래와 다르면 경고하고 false.
 * - 진짜 폴더다(링크면 받지 않는다).
 * - POSIX: 이 프로세스의 사용자 것이고, 그룹과 남이 쓸 수 없다.
 */
export function runDirUsable(runDir: string): boolean {
  let stat;
  try {
    stat = lstatSync(runDir);
  } catch {
    return false;
  }
  if (!stat.isDirectory()) {
    return refuse(runDir, '폴더가 아닙니다(링크는 받지 않습니다)');
  }
  const uid = process.getuid?.();
  if (uid !== undefined) {
    if (stat.uid !== uid) {
      return refuse(runDir, '다른 사용자의 폴더입니다');
    }
    if ((stat.mode & 0o022) !== 0) {
      return refuse(runDir, '그룹이나 다른 사용자가 쓸 수 있습니다(chmod 700 으로 고칩니다)');
    }
  }
  return true;
}

/**
 * 알림 파일을 읽는다. 폴더를 믿을 수 없거나, 파일이 없거나, 깨졌거나, 그 제품의 것이 아니거나,
 * 주소가 받을 수 없는 꼴이면 null. 던지지 않는다(표에 없는 `id` 만 던진다).
 */
export function readAnnouncement(id: PlatformId, runDir: string): Announcement | null {
  const known = knownPlatform(id);
  if (!runDirUsable(runDir)) {
    return null;
  }
  let fd: number | null = null;
  try {
    // 링크는 따라가지 않고, 이름 붙은 파이프에서 멈추지 않게 연다(그 상수가 없는 OS 에서는 0)
    fd = openSync(announcementFile(runDir, id), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    // 연 것을 본다. 이름으로 다시 보면 그 사이에 바꿔치기할 수 있다
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > ANNOUNCEMENT_MAX_BYTES) {
      return null;
    }
    const buffer = Buffer.alloc(ANNOUNCEMENT_MAX_BYTES + 1);
    const length = readSync(fd, buffer, 0, buffer.length, 0);
    if (length > ANNOUNCEMENT_MAX_BYTES) {
      return null;
    }
    const data: unknown = JSON.parse(buffer.toString('utf8', 0, length));
    if (typeof data !== 'object' || data === null) {
      return null;
    }
    const { id: fileId, url, pid, version, startedAt, token } = data as Record<string, unknown>;
    const checked = peerUrl(url);
    if (fileId !== id || checked === null || typeof pid !== 'number' || !Number.isInteger(pid) || pid < 1 || pid > PID_MAX) {
      return null;
    }
    return {
      id,
      name: known.name,
      version: versionOf(version),
      url: checked,
      port: portOf(checked)!,
      pid,
      startedAt: typeof startedAt === 'string' && STARTED_AT.test(startedAt) ? startedAt : null,
      token: isToken(token) ? token : null,
      proof: Object.hasOwn(data, 'proof'),
    };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // 이미 닫혔다
      }
    }
  }
}

/** 지운다(링크면 링크만). 지우지 못해도 던지지 않는다. */
export function discard(file: string): void {
  try {
    unlinkSync(file);
  } catch {
    // 없는 것으로 본다
  }
}

/** 시험에서 바꿔 넣는 것 */
export interface AtomicWriteSeams {
  /** 임시 파일 이름에 넣을 값(기본: 무작위 16자) */
  readonly suffix?: () => string;
  readonly rename?: (from: string, to: string) => void;
  readonly retryMs?: number;
}

/**
 * 임시 파일에 쓴 뒤 이름을 바꾼다(읽는 쪽이 반쯤 쓴 파일을 보지 않게). 실패하면 임시 파일을 지우고 던진다.
 *
 * - 임시 이름은 무작위이고 `wx`(있으면 실패)로 연다. 미리 심어 둔 링크를 따라가 다른 파일을 덮어쓰지 않는다.
 *   이미 있으면 지우고 한 번 다시 한다.
 * - 이름 바꾸기가 `EPERM`, `EBUSY`, `EACCES` 로 실패하면 잠깐 뒤 다시 한다({@link RENAME_RETRIES} 번).
 *   Windows 에서 백신이나 읽는 쪽이 파일을 잡고 있을 때 난다.
 */
export async function writeFileAtomic(file: string, text: string, seams: AtomicWriteSeams = {}): Promise<void> {
  const rename = seams.rename ?? renameSync;
  const temp = `${file}.${(seams.suffix ?? (() => randomBytes(8).toString('hex')))()}.tmp`;
  const create = (): void => writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try {
    try {
      create();
    } catch {
      discard(temp);
      create();
    }
    for (let attempt = 0; ; attempt += 1) {
      try {
        rename(temp, file);
        return;
      } catch (e) {
        if (attempt >= RENAME_RETRIES || !LOCKED.has((e as { code?: string }).code ?? '')) {
          throw e;
        }
        await sleep(seams.retryMs ?? RENAME_RETRY_MS);
      }
    }
  } catch (e) {
    discard(temp);
    throw e;
  }
}
