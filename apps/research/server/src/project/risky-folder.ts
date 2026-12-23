import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

import { isWindows } from '@forgestead/agent-core/platform/os.ts';

/**
 * 프로젝트로 등록하면 안 되는 폴더. 프로젝트 폴더는 `EXP_RUN` 샌드박스의 쓰기 범위이고 Claude 가 읽는 범위라,
 * 파일 시스템 맨 위, 홈 전체, 시스템 폴더, 홈의 설정 폴더를 등록하면 실험이 그 전체에 쓸 수 있게 된다.
 */

export interface RiskyOptions {
  readonly home: string;
  readonly windows: boolean;
}

/** 그 안 전부가 시스템 폴더(POSIX). */
const POSIX_SYSTEM = [
  '/System',
  '/Library',
  '/Applications',
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
  '/etc',
  '/dev',
  '/proc',
  '/sys',
  '/boot',
  '/root',
  '/snap',
  '/private/etc',
  '/var/lib',
  '/var/log',
];

/** 여러 사람, 프로그램이 함께 쓰는 폴더(통째로만 막고 그 아래 연구 폴더는 된다). */
const POSIX_SHARED = [
  '/Users',
  '/home',
  '/var',
  '/private',
  '/private/var',
  '/tmp',
  '/private/tmp',
  '/opt',
  '/Volumes',
  '/mnt',
  '/media',
  '/srv',
  '/Network',
];

/** 홈 바로 아래의 설정 폴더(점으로 시작하는 폴더도 모두). */
const HOME_SETTINGS = ['library', 'appdata'];

/**
 * 등록하면 안 되는 폴더면 그 이유, 괜찮으면 null.
 *
 * @param path 실제 경로(링크를 푼 것)
 */
export function riskyFolderReason(path: string, options: RiskyOptions = { home: homedir(), windows: isWindows() }): string | null {
  const p = options.windows ? win32 : posix;
  const norm = (s: string) => {
    const resolved = p.resolve(s);
    return options.windows ? resolved.toLowerCase() : resolved;
  };
  const inside = (parent: string, child: string) =>
    child === parent || child.startsWith(parent.endsWith(p.sep) ? parent : `${parent}${p.sep}`);
  const target = norm(path);
  const home = norm(options.home);

  if (p.parse(target).root === target) {
    return `파일 시스템 맨 위(${path})는 등록하지 않습니다. 연구 폴더 하나를 선택하세요.`;
  }
  if (target === home) {
    return `홈 폴더 전체(${path})는 등록하지 않습니다. 실험이 홈 전체에 쓸 수 있게 되기 때문입니다. 그 아래 연구 폴더를 선택하세요.`;
  }
  if (inside(target, home)) {
    return `홈 폴더를 품은 폴더(${path})는 등록하지 않습니다. 홈 아래 연구 폴더를 선택하세요.`;
  }
  // 내 홈 아래는 홈의 설정 폴더만 본다: 홈이 시스템 폴더 자리(Linux root 의 `/root`)에 있어도 그 아래 연구 폴더는 된다.
  // 홈이 파일 시스템 맨 위(`/`, `C:\`)면 모든 경로가 「홈 아래」라 이 지름길을 쓰지 않는다
  const homeIsRoot = p.parse(home).root === home;
  if (!homeIsRoot && inside(home, target)) {
    const parts = p.relative(home, target).split(p.sep);
    const first = parts[0] ?? '';
    if (first.startsWith('.') || HOME_SETTINGS.includes(first.toLowerCase())) {
      if (!options.windows && syncedFolder(parts)) {
        return null;
      }
      return `홈의 설정 폴더(${path})는 등록하지 않습니다. 앱과 도구의 설정, 비밀이 있는 곳입니다.`;
    }
    return null;
  }
  const drive = options.windows ? p.parse(home).root : '/';
  const system = options.windows
    ? ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData'].map((d) => norm(`${drive}${d}`))
    : POSIX_SYSTEM.map(norm);
  if (system.some((s) => inside(s, target))) {
    return `시스템 폴더(${path})는 등록하지 않습니다.`;
  }
  if (!options.windows && POSIX_SHARED.map(norm).includes(target)) {
    return `여러 프로그램이 함께 쓰는 폴더(${path})는 통째로 등록하지 않습니다. 그 아래 연구 폴더를 선택하세요.`;
  }
  return null;
}

/** macOS 의 동기화 폴더(iCloud Drive, Dropbox 등)는 `~/Library` 아래에 있다. 그 공급자 폴더 안쪽은 연구 폴더로 된다. */
const SYNCED_ROOTS = ['mobile documents', 'cloudstorage'];

function syncedFolder(parts: readonly string[]): boolean {
  // Library / <동기화 뿌리> / <공급자> / <연구 폴더...>
  return parts.length >= 4 && (parts[0] ?? '').toLowerCase() === 'library' && SYNCED_ROOTS.includes((parts[1] ?? '').toLowerCase());
}
