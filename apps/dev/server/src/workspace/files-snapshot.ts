import type { Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { compareText } from './files.ts';
import { millis, walkFiles } from './files-walk.ts';

/** 턴 앞뒤의 폴더 모습(파일 크기와 시각)과 그 차이. */

export const MAX_SNAPSHOT_FILES = 30_000;

export const MAX_CHANGED = 200;

/** 스냅샷에서 한꺼번에 부르는 stat 수. */
const STAT_CONCURRENCY = 16;

/** 파일 하나의 수정 시각(ms 정수)·크기. */
export interface FileStamp {
  readonly mtime: number;
  readonly size: number;
}

/** 폴더 전체의 (상대 경로('/' 구분) → 수정 시각·크기). */
export type Snapshot = Map<string, FileStamp>;

/** stat 결과의 수정 시각·크기(스냅샷과 같은 기준). */
export function stampOf(st: Pick<Stats, 'mtimeMs' | 'size'>): FileStamp {
  return { mtime: millis(st.mtimeMs), size: st.size };
}

/**
 * 폴더 전체의 (상대 경로 → 수정 시각·크기). 파일이 {@link MAX_SNAPSHOT_FILES} 를 넘거나 루트를 읽지 못하면 null(변경 표시를 생략한다).
 * 링크는 따라가지 않고 일반 파일만 담는다(Java `walkFileTree` 와 같다).
 *
 * stat 은 일반 파일마다 한 번만 부른다: 폴더·종류 구분은 목록(`readdir` 의 종류)으로 하고, 크기·시각은 stat 으로만 얻을 수 있다.
 * stat 이 느린 호스트가 있어(Java 에서 4,700개에 17초를 잰 적이 있다) 여럿을 함께 부르고, 비동기로 해서 그동안 서버가 멈추지 않게 한다.
 */
export async function snapshot(root: string): Promise<Snapshot | null> {
  const base = resolve(root);
  const walked = await walkFiles(base, MAX_SNAPSHOT_FILES);
  if (walked === null || walked.over) {
    return null;
  }
  const out: Snapshot = new Map();
  await eachLimit(walked.files, STAT_CONCURRENCY, async (rel) => {
    try {
      const st = await lstat(join(base, rel));
      if (st.isFile()) {
        out.set(rel, stampOf(st));
      }
    } catch {
      // 목록을 읽은 뒤에 지워진 파일
    }
  });
  return out;
}

/** 두 스냅샷의 차이: "A 경로"(새 파일) · "M 경로"(수정) · "D 경로"(삭제), 경로순, 최대 `max` 줄(넘으면 끝에 안내 한 줄). 되돌리기 지점은 잘리지 않은 전체가 필요해 `Infinity` 를 준다. */
export function changes(before: Snapshot | null | undefined, after: Snapshot | null | undefined, max: number = MAX_CHANGED): string[] {
  if (before == null || after == null) {
    return [];
  }
  const names = [...new Set([...before.keys(), ...after.keys()])].sort(compareText);
  const out: string[] = [];
  for (const n of names) {
    const b = before.get(n);
    const a = after.get(n);
    const kind = b === undefined ? 'A' : a === undefined ? 'D' : a.mtime !== b.mtime || a.size !== b.size ? 'M' : null;
    if (kind !== null) {
      if (out.length >= max) {
        out.push('… 그 밖에 더 있음');
        break;
      }
      out.push(`${kind} ${n}`);
    }
  }
  return out;
}

/** 항목마다 `job` 을 부르되 한꺼번에 `limit` 개까지만. */
async function eachLimit<T>(items: readonly T[], limit: number, job: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await job(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
