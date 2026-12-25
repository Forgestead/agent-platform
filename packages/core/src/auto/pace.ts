/**
 * 통합 화면이 정한 배분을 플랫폼이 읽는 자리(`<runDir>/pace.json`). 통합 화면만 쓰고, 플랫폼은 새 자동 작업을 시작하기 전에 본다.
 *
 * - 파일이 없거나, 쓴 프로세스가 끝났거나, PC 를 켜기 전의 것이면 막지 않는다. 플랫폼 하나만 쓰는 사람은 전과 같다.
 * - 이미 시작한 작업과 사람이 시킨 작업에는 걸지 않는다. 그 구별은 플랫폼이 한다.
 * - HTTP 로 받지 않는 까닭: 플랫폼의 상태를 바꾸는 요청은 화면에서 온 것만 받는다. 알림 폴더는 플랫폼의 Claude 세션이 읽거나
 *   쓰지 못하게 막아 둔 자리다.
 */
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';

import type { PaceHold, PaceKind } from '../api/auto.ts';
import type { PlatformId } from '../api/peers.ts';
import { log } from '../log.ts';
import { pidAlive, runDirUsable, writeFileAtomic } from '../platform/peer-file.ts';
import { repeat } from '../platform/schedule.ts';

export type PaceHolds = Partial<Record<PlatformId, PaceHold>>;

const KINDS: readonly PaceKind[] = ['paused', 'usage', 'order'];
const MAX_BYTES = 4096;
const TEXT_MAX = 200;
/** 켠 시각을 재는 데 드는 오차 */
const BOOT_SLACK_MS = 60_000;
const WATCH_MS = 5_000;

export function paceFile(runDir: string): string {
  return join(runDir, 'pace.json');
}

/** 통합 화면이 쓴다. 폴더를 믿을 수 없으면 쓰지 않고 false. */
export async function writePace(runDir: string, holds: PaceHolds, now: number = Date.now()): Promise<boolean> {
  if (!runDirUsable(runDir)) {
    return false;
  }
  await writeFileAtomic(paceFile(runDir), `${JSON.stringify({ pid: process.pid, at: now, holds })}\n`);
  return true;
}

export interface PaceSeams {
  readonly alive?: (pid: number) => boolean;
  /** PC 를 켠 시각(밀리초) */
  readonly bootedAt?: () => number;
}

/** 이 플랫폼의 새 자동 작업을 막는 이유. 막지 않으면 null. 던지지 않는다. */
export function readPace(id: PlatformId, runDir: string, seams: PaceSeams = {}): PaceHold | null {
  if (!runDirUsable(runDir)) {
    return null;
  }
  const raw = readSmall(paceFile(runDir));
  if (!isRecord(raw) || typeof raw.pid !== 'number' || typeof raw.at !== 'number' || !isRecord(raw.holds)) {
    return null;
  }
  const booted = (seams.bootedAt ?? (() => Date.now() - uptime() * 1000))();
  if (raw.at < booted - BOOT_SLACK_MS || !(seams.alive ?? pidAlive)(raw.pid)) {
    return null;
  }
  const hold = raw.holds[id];
  if (!isRecord(hold) || typeof hold.text !== 'string') {
    return null;
  }
  const kind = KINDS.find((k) => k === hold.kind);
  return kind === undefined ? null : { kind, text: hold.text.slice(0, TEXT_MAX) };
}

/** 플랫폼이 쓰는 문. 새 자동 작업 앞에서 `hold()` 를 보고, 풀리면 {@link AutoGate.watch} 로 이어 간다. */
export interface AutoGate {
  hold(): PaceHold | null;
  /** 막혔다가 풀리거나 이유가 바뀌면 부른다. 돌려주는 함수를 부르면 멈춘다. */
  watch(changed: () => void): () => void;
}

/** 막지 않는 문(시험, 통합 화면 없이 만드는 곳) */
export const OPEN_GATE: AutoGate = { hold: () => null, watch: () => () => {} };

export function autoGate(id: PlatformId, peers: { readonly enabled: boolean; readonly runDir: string }, everyMs = WATCH_MS): AutoGate {
  if (!peers.enabled) {
    return OPEN_GATE;
  }
  const hold = (): PaceHold | null => readPace(id, peers.runDir);
  return {
    hold,
    watch(changed) {
      let last = hold();
      return repeat(
        '자동 진행 배분',
        () => {
          const next = hold();
          if (next?.kind !== last?.kind || next?.text !== last?.text) {
            last = next;
            log.info(next === null ? '자동 진행을 이어 갑니다.' : `새 자동 작업을 시작하지 않습니다: ${next.text}`);
            changed();
          }
        },
        { initialDelayMs: everyMs, delayMs: everyMs },
      );
    },
  };
}

/** 링크를 따라가지 않고, 상한 이하의 보통 파일만 JSON 으로 읽는다. 아니면 null. */
function readSmall(file: string): unknown {
  let fd: number | null = null;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) {
      return null;
    }
    const buffer = Buffer.alloc(MAX_BYTES);
    return JSON.parse(buffer.toString('utf8', 0, readSync(fd, buffer, 0, buffer.length, 0))) as unknown;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      closeSync(fd);
    }
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
