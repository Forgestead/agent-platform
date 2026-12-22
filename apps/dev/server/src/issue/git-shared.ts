import { mkdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

/** `GitExec` 와 부품이 함께 쓰는 작은 함수: 경로와 SHA 확인, 글 다듬기. */

export function requireNoDotSegments(value: string | null | undefined, what: string): void {
  if (value == null) {
    return;
  }
  for (const part of value.split(/[/\\]/)) {
    if (part === '.' || part === '..') {
      throw new Error(`${what}에 '.'·'..' 세그먼트는 쓸 수 없습니다: ${value}`);
    }
  }
}

/** 전체 SHA(40자, sha256 저장소면 64자)만 받는다 — 옵션·범위 표기로 읽히지 않게. */
export function requireSha(value: string): void {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)) {
    throw new Error(`전체 SHA 가 아닙니다: ${value.slice(0, 80)}`);
  }
}

export function tampered(dir: string, why: string): Error {
  return new Error(`worktree 무결성 확인 실패(${why}): ${basename(dir)}`);
}

/** 세션(`<base>__wt/issue-N`)·참고(`<base>__ref/<branch>`) worktree 의 기준 clone. 그 밖은 null. */
export function baseOf(dir: string): string | null {
  const parent = dirname(resolve(dir));
  const name = basename(parent);
  for (const suffix of ['__wt', '__ref']) {
    if (name.endsWith(suffix) && name.length > suffix.length) {
      return join(dirname(parent), name.slice(0, -suffix.length));
    }
  }
  return null;
}

/** 인증 정보가 든 주소(`https://user:pass@…`)는 오류 글·로그에 싣지 않는다. */
export function redact(args: readonly string[]): string[] {
  return args.map((a) => (a.includes('@') && a.startsWith('http') ? '<url>' : a));
}

export function truncate(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n... (생략)` : text;
}

/** worktree 작업의 `#serial` 열쇠: 그 기준 clone 경로(`repoDir` 과 같은 글자). worktree 가 아니면 그 경로 자체. */
export function queueKey(dir: string): string {
  return baseOf(dir) ?? resolve(dir);
}

export function orDefault(s: string | null | undefined, fallback: string): string {
  return s == null || s.trim() === '' ? fallback : s;
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function mkdirs(dir: string, what: string): void {
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    throw new Error(`${what}: ${dir}`);
  }
}
