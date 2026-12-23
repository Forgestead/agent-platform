import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, win32 } from 'node:path';

import { realPath } from '@forgestead/agent-core/platform/real-path.ts';

import { type PathScope, READ_FILE_TOOLS, WRITE_FILE_TOOLS } from './path-rules.ts';

/** 파일 도구 호출이 허용한 폴더 안인지 실행 직전에 보는 훅의 판정. */

/**
 * 파일 도구 호출이 닿는 경로(입력 그대로). 알 수 없으면 null — 부르는 쪽은 밖으로 본다(묻는다).
 * Glob 의 패턴이 절대 경로·`~`·`..` 로 밖을 가리킬 수 있어 그런 패턴도 null 이다.
 */
export function fileToolPaths(tool: string, input: unknown): string[] | null {
  const o = (input ?? {}) as Record<string, unknown>;
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
  switch (tool) {
    case 'Read':
    case 'Edit':
    case 'Write':
    case 'MultiEdit': {
      const p = text(o.file_path);
      return p === null ? null : [p];
    }
    case 'NotebookEdit': {
      const p = text(o.notebook_path);
      return p === null ? null : [p];
    }
    case 'Grep':
    case 'LS':
      // 경로를 주지 않으면 작업 폴더를 찾는다
      return [text(o.path) ?? '.'];
    case 'Glob': {
      // 패턴의 고정된 앞부분(첫 글롭 조각 전까지)이 가리키는 폴더를 본다. 절대·`~` 패턴은 그 자리, 아니면 `path`(없으면 작업 폴더) 아래.
      // 글롭 조각 뒤의 `..` 는 어디로 갈지 알 수 없어 null(밖으로 본다)
      const base = text(o.path) ?? '.';
      const pattern = text(o.pattern) ?? '';
      if (process.platform !== 'win32' && !pattern.startsWith('/') && win32.isAbsolute(pattern) && /^[A-Za-z]:/.test(pattern)) {
        return null;
      }
      const parts = pattern.split(/[\\/]/);
      const first = parts.findIndex((seg) => /[*?[{]/.test(seg));
      if (first !== -1 && parts.slice(first).includes('..')) {
        return null;
      }
      const prefix = (first === -1 ? parts : parts.slice(0, first)).join('/');
      if (prefix === '') {
        return [pattern.startsWith('/') ? '/' : base];
      }
      return [prefix.startsWith('~') || isAbsolute(prefix) || win32.isAbsolute(prefix) ? prefix : join(base, prefix)];
    }
    default:
      return null;
  }
}

/**
 * `path` 가 `roots` 중 하나의 안(그 폴더 자신 포함)인가. 상대 경로는 `cwd` 기준, `~` 는 홈. 링크를 푼 실제 경로로 견준다 —
 * 작업 폴더 안의 링크가 밖을 가리키면 밖이다. 없는 파일(새로 쓸 파일)은 있는 가장 가까운 위 폴더의 실제 경로에 나머지를 붙여 본다.
 */
export function insideDirs(path: string, cwd: string, roots: readonly string[]): boolean {
  const expanded = path === '~' ? homedir() : path.startsWith('~/') || path.startsWith('~\\') ? join(homedir(), path.slice(2)) : path;
  const target = realOrNearest(resolve(cwd, expanded));
  const fold = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s);
  return roots.some((root) => {
    const rel = relative(fold(realOrNearest(resolve(root))), fold(target));
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  });
}

/**
 * 「확인 후 실행」: 이 파일 도구 호출이 작업 폴더와 밖의 자리 안에 머무는가(그러면 묻지 않고 돌린다). 읽는 도구는 읽는 자리·쓰는 자리,
 * 쓰는 도구는 쓰는 자리만 본다. 경로를 알 수 없으면 false(묻는다).
 */
export function fileCallInScope(tool: string, input: unknown, cwd: string, scope: PathScope = {}): boolean {
  const paths = fileToolPaths(tool, input);
  if (paths === null) {
    return false;
  }
  const writes = WRITE_FILE_TOOLS.includes(tool);
  const roots = [cwd, ...(scope.writeDirs ?? []), ...(writes ? [] : (scope.readDirs ?? []))];
  return paths.every((p) => insideDirs(p, cwd, roots));
}

/** 파일 도구(읽기·쓰기)인가. */
export function isFileTool(tool: string): boolean {
  return READ_FILE_TOOLS.includes(tool) || WRITE_FILE_TOOLS.includes(tool);
}

/**
 * 설정(`*_TOOLS`)에 일부러 적은 파일 도구의 경로 규칙(`Read(//opt/docs/**)`·`Read(~/notes/**)`)이 가리키는 자리: 패턴의 고정된 앞부분
 * (첫 글롭 조각 전까지). 범위 지킴 훅({@link scopeGuardDecision})이 사람이 연 자리를 막지 않게 범위에 더한다. 작업 폴더 기준 규칙
 * (`./…`·`/…`·이름만)은 작업 폴더 안이라 따로 더하지 않는다. `!` 로 시작하는 규칙은 빼는 규칙이라 보지 않는다.
 */
export function explicitRuleRoots(
  allowed: readonly string[] | null | undefined,
  windows: boolean = process.platform === 'win32',
): PathScope {
  const readDirs: string[] = [];
  const writeDirs: string[] = [];
  for (const entry of allowed ?? []) {
    const m = /^([A-Za-z]+)\((.+)\)$/.exec(entry.trim());
    if (m === null || !isFileTool(m[1]!)) {
      continue;
    }
    const pattern = m[2]!.trim();
    let base: string;
    let rest: string;
    if (pattern.startsWith('//')) {
      const drive = windows ? /^\/\/([A-Za-z])(?:\/|$)(.*)$/.exec(pattern) : null;
      [base, rest] = drive === null ? ['/', pattern.slice(2)] : [`${drive[1]!.toUpperCase()}:\\`, drive[2]!];
    } else if (pattern.startsWith('~/')) {
      [base, rest] = [homedir(), pattern.slice(2)];
    } else {
      continue;
    }
    const parts = rest.split('/');
    const first = parts.findIndex((seg) => /[*?[]/.test(seg));
    const root = (windows ? win32.join : posix.join)(base, ...(first === -1 ? parts : parts.slice(0, first)));
    (WRITE_FILE_TOOLS.includes(m[1]!) ? writeDirs : readDirs).push(root);
  }
  return { readDirs, writeDirs };
}

/** 범위 지킴 훅이 막을 때 세션에 돌려주는 까닭. */
export const OUT_OF_SCOPE_REASON = '작업 폴더 밖이라 이 세션에서 열 수 없습니다(플랫폼 읽기 범위).';

/**
 * 범위 지킴(3.8.2, PR #46 검수): 허용 목록을 쓰는 세션(`dontAsk`·`acceptEdits`)의 PreToolUse 훅이 내릴 판단. 파일 도구 호출이 작업 폴더와
 * 연 자리, 같은 세션의 넘친 출력 파일 밖이면 거부한다. 그 세션들은 사용자·대상 저장소의 Claude Code 설정을 함께 싣는데, 그 설정의
 * 이름만 적은 `Read` 허용이나 `additionalDirectories` 가 `scopeFileTools` 의 경로 규칙을 비켜 간다 — 훅의 거부는 설정의 허용보다 앞선다.
 * 파일 도구가 아니면 null(손대지 않는다).
 */
export function scopeGuardDecision(
  tool: string,
  input: unknown,
  ctx: { readonly cwd: string; readonly scope: PathScope; readonly sessionIds: readonly string[]; readonly configDir: string },
): 'allow' | 'deny' | null {
  if (!isFileTool(tool)) {
    return null;
  }
  if (fileCallInScope(tool, input, ctx.cwd, ctx.scope)) {
    return 'allow';
  }
  return ctx.sessionIds.some((sid) => ownToolResult(tool, input, ctx.cwd, sid, ctx.configDir)) ? 'allow' : 'deny';
}

/**
 * 「확인 후 실행」: 이 세션의 넘친 출력 파일을 읽는 Read 인가(`<Claude 설정 폴더>/projects/<slug>/<세션 id>/tool-results/…`).
 * Claude Code 는 큰 출력을 이 파일에 저장하고 읽으라고 한다. 허용 목록을 쓰는 세션에서는 `Read(./**)` 만으로도 읽힌다
 * (2.1.347, 분석·PR 리뷰 실측) — 「확인 후 실행」에서도 묻지 않게 같은 세션의 그 자리만 연다.
 */
export function ownToolResult(tool: string, input: unknown, cwd: string, sessionId: string, configDir: string): boolean {
  const paths = tool === 'Read' ? fileToolPaths(tool, input) : null;
  if (paths === null || sessionId.trim() === '') {
    return false;
  }
  const projects = realOrNearest(resolve(configDir, 'projects'));
  return paths.every((p) => {
    const rel = relative(projects, realOrNearest(resolve(cwd, p)));
    const parts = rel.split(/[\\/]/);
    return !rel.startsWith('..') && !isAbsolute(rel) && parts.length >= 4 && parts[1] === sessionId && parts[2] === 'tool-results';
  });
}

function realOrNearest(path: string): string {
  const rest: string[] = [];
  let at = path;
  for (;;) {
    try {
      return join(realPath(at), ...rest);
    } catch {
      const up = dirname(at);
      if (up === at) {
        return path;
      }
      rest.unshift(basename(at));
      at = up;
    }
  }
}
