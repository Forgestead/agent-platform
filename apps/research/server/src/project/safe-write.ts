import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fchmodSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  type Stats,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { insideRoot } from './paths.ts';

/**
 * 서버가 프로젝트 폴더에 쓰는 곳(PDF, 노트, bib, `plan.md`, `RESEARCH.md`)은 모두 이 함수들로 쓴다.
 * 폴더 안에 링크가 끼어 있으면(실험의 셸이 만들 수 있다) 서버가 그 링크를 따라 밖을 지우거나 쓰게 되므로,
 * 경로의 디렉터리마다 `lstat` 으로 링크가 아닌지 보고, 대상 파일이 링크면 거부한다. 파일은 `O_NOFOLLOW` 로 연다.
 *
 * 남는 틈: `lstat` 으로 확인한 뒤 열기 전에 중간 디렉터리를 링크로 바꿔치기하는 경쟁은 막지 못한다(README 「남은 위험」).
 */

/** 링크를 따르지 않는 열기 깃발(Windows 에는 없다 — 그때는 앞의 `lstat` 검사만). */
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;

function linkError(rel: string): InputError {
  return new InputError(`프로젝트 폴더 안의 ${rel} 가 링크라 서버가 쓰지 않습니다(폴더 밖을 가리킬 수 있습니다).`);
}

function lstatOrNull(path: string): Stats | null {
  return lstatSync(path, { throwIfNoEntry: false }) ?? null;
}

/**
 * 프로젝트 폴더 안의 디렉터리 `rel`(`/` 구분)을 링크 없이 만든다(있으면 확인만).
 *
 * @returns 절대 경로
 * @throws InputError 경로에 링크나 디렉터리가 아닌 것이 끼어 있을 때, 실제 경로가 폴더 밖일 때
 */
export function ensureDirInside(root: string, rel: string): string {
  let current = root;
  const walked: string[] = [];
  for (const part of rel.split('/').filter((p) => p !== '' && p !== '.')) {
    if (part === '..') {
      throw new InputError(`프로젝트 폴더 밖 경로입니다: ${rel}`);
    }
    walked.push(part);
    current = join(current, part);
    const st = lstatOrNull(current);
    if (st === null) {
      mkdirSync(current);
    } else if (st.isSymbolicLink()) {
      throw linkError(walked.join('/'));
    } else if (!st.isDirectory()) {
      throw new InputError(`프로젝트 폴더 안의 ${walked.join('/')} 가 폴더가 아닙니다.`);
    }
  }
  if (insideRoot(root, current) === null) {
    throw new InputError(`프로젝트 폴더 밖 경로입니다: ${rel}`);
  }
  return current;
}

/** 파일 쓰기의 선택. */
export interface WriteOptions {
  /** 이미 있으면 거부한다(겹치지 않는 이름을 고른 뒤의 PDF). */
  readonly exclusive?: boolean;
}

/**
 * 프로젝트 폴더 안의 파일 `rel` 을 쓴다. 디렉터리는 {@link ensureDirInside} 로 확인하고, 대상이 링크면 거부한다.
 *
 * 있는 파일은 그 자리(inode)에 덮어쓰지 않고, 같은 폴더의 새 임시 파일에 쓴 뒤 이름을 바꿔 갈아 끼운다. 대상이 폴더 밖
 * 파일의 하드 링크로 바뀌어 있어도(실험의 셸이 만들 수 있다) 밖 파일은 그대로다. 이름 바꾸기는 링크를 따르지 않는다.
 *
 * @returns 절대 경로
 */
export function writeInside(root: string, rel: string, data: string | Uint8Array, options: WriteOptions = {}): string {
  const cut = rel.lastIndexOf('/');
  const dir = ensureDirInside(root, cut < 0 ? '' : rel.slice(0, cut));
  const name = cut < 0 ? rel : rel.slice(cut + 1);
  const file = join(dir, name);
  const st = lstatOrNull(file);
  if (st?.isSymbolicLink() === true) {
    throw linkError(rel);
  }
  if (st !== null && !st.isFile()) {
    throw new InputError(`프로젝트 폴더 안의 ${rel} 가 파일이 아닙니다.`);
  }
  if (options.exclusive === true) {
    writeNew(file, data);
    return file;
  }
  const temp = join(dir, `.${name}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    // 있던 파일의 권한을 임시 파일에 옮긴다(갈아 끼워도 0600 이 0644 로 풀리지 않게)
    writeNew(temp, data, st === null ? null : st.mode & 0o7777);
    renameSync(temp, file);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
  return file;
}

/**
 * 없는 파일을 새로 만들어 쓴다(있거나 링크면 실패: `O_EXCL`).
 *
 * @param mode 줄 권한(null 이면 0644 에 umask). 주면 umask 와 상관없이 그대로 맞춘다.
 */
function writeNew(file: string, data: string | Uint8Array, mode: number | null = null): void {
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, mode ?? 0o644);
  try {
    if (mode !== null) {
      fchmodSync(fd, mode);
    }
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    let at = 0;
    while (at < bytes.length) {
      at += writeSync(fd, bytes, at, bytes.length - at);
    }
  } finally {
    closeSync(fd);
  }
}

/** 링크가 아닌 일반 파일이고 첫 줄이 `mark` 로 시작하는가(서버가 만든 파일의 표식). */
export function hasMark(file: string, mark: string): boolean {
  const st = lstatOrNull(file);
  if (st === null || !st.isFile()) {
    return false;
  }
  const fd = openSync(file, constants.O_RDONLY | NOFOLLOW);
  try {
    const head = Buffer.alloc(Math.min(st.size, Buffer.byteLength(mark) + 16));
    readSync(fd, head, 0, head.length, 0);
    return head.toString('utf8').startsWith(mark);
  } finally {
    closeSync(fd);
  }
}

/** 파일이 있으면(링크 포함) true. */
export function existsNoFollow(path: string): boolean {
  return lstatOrNull(path) !== null;
}

/** 서버 표식이 있는 일반 파일만 지운다. 지웠으면 true. */
export function removeIfMarked(file: string, mark: string): boolean {
  if (!hasMark(file, mark)) {
    return false;
  }
  rmSync(file, { force: true });
  return true;
}
