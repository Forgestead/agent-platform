import { statSync } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, rm, stat, unlink, utimes } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import { MAX_FILE_BYTES } from './checkpoint-limits.ts';
import type { ChangeItem, ChangeKind } from './checkpoints.ts';
import { resolveInside } from './files.ts';
import { stampOf } from './files-snapshot.ts';

/** 체크포인트의 파일 다루기: 시각을 지키는 복사, 되돌려 쓰기, 비교, 지우기. */

/**
 * 떼어 두기는 지운 것·고친 것을 새 파일보다 먼저: 대소문자만 바꾼 이름(`a.md` → `A.md`, "A A.md" 가 "D a.md" 보다 앞에 온다)을
 * 대소문자를 가리지 않는 파일 시스템(macOS·Windows)에서 새 파일부터 처리하면, 사본의 옛 내용을 새 내용으로 덮은 뒤 그것을 「요청 전」으로 옮긴다.
 */
export const CAPTURE_ORDER: Record<ChangeKind, number> = { D: 0, M: 1, A: 2 };

/** 되돌리기는 반대로 새 파일을 먼저 지운다: 같은 경우에 옛 이름을 먼저 되살리면 그것을 「다시 생긴 새 파일」로 보고 지운다. */
export const REVERT_ORDER: Record<ChangeKind, number> = { A: 0, M: 1, D: 2 };

export function inOrder(items: readonly ChangeItem[], order: Record<ChangeKind, number>): ChangeItem[] {
  return [...items].sort((a, b) => order[a.kind] - order[b.kind]); // 같은 종류 안에서는 목록 순서(안정 정렬)
}

/** "A|M|D 경로" 줄들 → 변경 목록. 형식이 맞지 않는 줄(「… 그 밖에 더 있음」 등)은 버리고, 같은 경로는 처음 것만. */
export function parse(lines: readonly string[]): ChangeItem[] {
  const out: ChangeItem[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    const kind = l[0];
    if (l.length > 2 && l[1] === ' ' && (kind === 'A' || kind === 'M' || kind === 'D')) {
      const path = l.slice(2);
      if (!seen.has(path)) {
        seen.add(path);
        out.push({ kind, path });
      }
    }
  }
  return out;
}

/**
 * 보관 폴더(플랫폼 것) 안의 경로. 벗어나거나 그 폴더 자신이면 null. 목록의 경로는 플랫폼의 스냅샷에서 나온 것이고
 * 보관 폴더에는 플랫폼만 쓰므로 글자로만 본다(링크는 없다).
 */
export function under(base: string, rel: string): string | null {
  const p = resolve(base, rel);
  const r = relative(base, p);
  return r !== '' && r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r) ? p : null;
}

/**
 * 작업 공간 폴더(세션이 쓰는 곳) 안의 경로. 실제 경로로 확인한다 — 세션이 폴더 자리에 바깥을 가리키는 링크를 두었으면,
 * 되돌리기가 그 링크를 따라 작업 공간 밖에 파일을 쓰거나 지울 수 있다. 벗어나거나 루트 자신이면 null.
 */
export function userPath(root: string, rel: string): string | null {
  try {
    const p = resolveInside(root, rel);
    return p === root ? null : p;
  } catch {
    return null;
  }
}

/**
 * 보관 폴더 안으로 복사하고 원본의 수정 시각(스냅샷과 같은 ms 정수)을 단다 — 다음 맞춤 때 바뀌지 않은 파일을 다시 복사하지 않게.
 * Bun 의 copyFile 은 시각을 옮기지 않는다(실측). 시각은 복사 전에 읽는다: 복사 중에 원본이 바뀌면 사본이 옛 시각을 달아 다음 맞춤 때 다시 복사된다.
 * 대상 자리에 있던 것(옛 사본·파일이 폴더로 바뀐 자리의 빈 폴더)은 먼저 지운다 — 보관 폴더 안이라 안전하고, 읽기 전용 사본도 덮을 수 있다.
 */
export async function copyKeepingTime(from: string, to: string): Promise<void> {
  const st = await stat(from);
  await mkdir(dirname(to), { recursive: true });
  await rm(to, { recursive: true, force: true, maxRetries: 3 });
  await copyFile(from, to);
  const mtime = new Date(stampOf(st).mtime);
  await utimes(to, mtime, mtime);
}

/**
 * 사용자 폴더로 되돌려 놓는다. 수정 시각은 옮기지 않고 지금 시각을 단다 — 옛 시각이 붙으면 그 사이에 만든 빌드 산출물보다 오래돼
 * make 같은 도구가 다시 빌드하지 않는다(Windows 의 복사는 시각까지 옮기므로 직접 단다).
 * 그 자리가 링크면(깨진 링크 포함) 링크를 지우고 일반 파일로 쓴다 — 링크를 따라 다른 곳에 쓰지 않게(Java 의 REPLACE_EXISTING 과 같다).
 */
export async function restore(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  const l = await lstat(to).catch(() => null);
  if (l?.isSymbolicLink()) {
    await unlink(to);
  }
  await copyFile(from, to);
  const now = new Date();
  await utimes(to, now, now);
}

/** 내용이 같은가(크기를 먼저 본다 — 보관본은 {@link MAX_FILE_BYTES} 이하라 다 읽어도 된다). */
export async function same(a: string, b: string): Promise<boolean> {
  const [sa, sb] = await Promise.all([stat(a), stat(b)]);
  if (sa.size !== sb.size) {
    return false;
  }
  const [da, db] = await Promise.all([readFile(a), readFile(b)]);
  return da.equals(db);
}

/** 링크를 따라가서 있는가(Java `Files.exists`). */
export async function exists(p: string): Promise<boolean> {
  return (await stat(p).catch(() => null)) !== null;
}

export async function isFile(p: string): Promise<boolean> {
  return (await stat(p).catch(() => null))?.isFile() ?? false;
}

export function isFileSync(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** 폴더째 지운다. 실패하면 그대로 둔다(남은 것은 다음 정리 때 지운다). */
export async function removeTree(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}
