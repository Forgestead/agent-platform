import { type Dirent, existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

import { realPath } from '@forgestead/agent-core/platform/real-path.ts';

import type { BrowseItem, BrowseResult, Crumb } from '../api/workspace.ts';
import { compareText, isDirectory, isFile, MAX_LIST } from './files.ts';

/** 작업 공간 등록 창의 폴더 고르기. */

/**
 * Windows 에서 숨김 속성이 붙은 폴더(홈·드라이브 루트의 시스템 폴더와 옛 이름의 연결 폴더). Java 는 `Files.isHidden` 으로
 * 속성을 읽었지만 Bun 은 속성을 알려 주지 않아 이름으로 거른다(소문자로 비교).
 */
const WINDOWS_HIDDEN: ReadonlySet<string> = new Set([
  'appdata',
  'application data',
  'cookies',
  'local settings',
  'my documents',
  'my music',
  'my pictures',
  'my videos',
  'nethood',
  'printhood',
  'recent',
  'sendto',
  'start menu',
  'templates',
  'documents and settings',
  'programdata',
  'recovery',
  'system volume information',
  'config.msi',
  'msocache',
]);

/**
 * 등록할 폴더를 고르기 위한 한 단계 목록: 하위 폴더 이름만 보여 준다(파일 내용·이름은 싣지 않는다). 숨김 폴더(. 이나 $ 로 시작)는 뺀다.
 * `dir` 이 비었거나 없는 경로면 `start`(기본 위치)에서 시작한다.
 */
export function browse(dir: string | null | undefined, start: string): BrowseResult {
  let d = (dir ?? '').trim();
  if (d.length >= 2 && d.startsWith('"') && d.endsWith('"')) {
    d = d.slice(1, -1).trim();
  }
  let p: string | null = null;
  if (d !== '' && !d.includes('\0') && isAbsolute(d) && isDirectory(d)) {
    try {
      p = realPath(d);
    } catch {
      p = null;
    }
  }
  const missing = d !== '' && p === null;
  if (p === null) {
    try {
      p = realPath(start);
    } catch {
      p = resolve(homedir());
    }
  }
  const here = p;
  const items: BrowseItem[] = [];
  let more = false;
  let entries: Dirent[] = [];
  try {
    entries = readdirSync(here, { withFileTypes: true });
  } catch {
    // 읽을 수 없는 폴더(권한): 빈 목록으로 보여 준다
  }
  for (const e of entries) {
    const name = e.name;
    const c = join(here, name);
    if (!(e.isDirectory() || (e.isSymbolicLink() && isDirectory(c)))) {
      continue;
    }
    if (name.startsWith('.') || name.startsWith('$') || hiddenOnWindows(name)) {
      continue;
    }
    if (items.length >= MAX_LIST) {
      more = true;
      break;
    }
    items.push({ name, path: c, git: existsSync(join(c, '.git')) });
  }
  items.sort((a, b) => compareText(a.name.toLowerCase(), b.name.toLowerCase()));
  const crumbs: Crumb[] = [];
  for (let c = here; ;) {
    crumbs.unshift({ name: basename(c) || c, path: c });
    const up = dirname(c);
    if (up === c) {
      break;
    }
    c = up;
  }
  const parent = dirname(here) === here ? null : dirname(here);
  return {
    dir: here,
    parent,
    crumbs,
    items,
    more,
    roots: driveRoots(),
    git: existsSync(join(here, '.git')),
    claudeMd: isFile(join(here, 'CLAUDE.md')),
    ...(missing ? { missing: d } : {}),
  };
}

function hiddenOnWindows(name: string): boolean {
  return process.platform === 'win32' && WINDOWS_HIDDEN.has(name.toLowerCase());
}

/** 드라이브 루트. Windows 는 있는 드라이브(C: ~ Z:), 그 밖은 '/'. */
function driveRoots(): string[] {
  if (process.platform !== 'win32') {
    return ['/'];
  }
  const out: string[] = [];
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const root = `${letter}:\\`;
    if (existsSync(root)) {
      out.push(root);
    }
  }
  return out;
}
