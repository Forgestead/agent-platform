import { posix, win32 } from 'node:path';

import { WORK_DIR_RULE } from '@forgestead/agent-core/claude/path-rules.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { realPathOr } from '@forgestead/agent-core/platform/real-path.ts';

/** 폴더 경로를 Claude Code 의 파일 도구 권한 규칙(`Read(//…/**)` 꼴)으로 바꾼다. */

export const EDIT_TOOLS: readonly string[] = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

/**
 * 파일을 읽는 도구. 허용 목록에 **이름만** 적으면 작업 폴더 밖도 읽힌다(Claude Code 2.1.346, `dontAsk` 의 Read·Glob·Grep 실측) —
 * {@link scopeFileTools} 가 경로 규칙으로 바꾼다. `LS` 는 지금 Claude Code 에 없는 도구지만 설정에 남아 있어 같이 묶는다.
 */
export const READ_FILE_TOOLS: readonly string[] = ['Read', 'Grep', 'Glob', 'LS'];

/** 파일을 쓰는 도구. 이름만 적으면 밖도 써진다(`acceptEdits` 의 Write 실측). {@link EDIT_TOOLS} 와 같은 목록이다. */
export const WRITE_FILE_TOOLS: readonly string[] = EDIT_TOOLS;

/**
 * 작업 폴더(`cwd`) 밖에서 세션이 꼭 읽거나 써야 하는 자리(절대 경로). 이슈의 참고 저장소, 질의의 다른 저장소·첨부, 플랫폼 스킬 파일,
 * 플랫폼 관리의 임시 파일 자리가 그렇다. 쓰는 자리는 읽기도 한다.
 */
export interface PathScope {
  readonly readDirs?: readonly string[] | null;
  readonly writeDirs?: readonly string[] | null;
}

/**
 * gitignore 패턴 문법 글자. Claude Code 는 권한 규칙의 경로를 gitignore 패턴으로 읽는다(문서: `Edit(./Finance (2024)/**)` 는
 * 그 이름 그대로 맞는다 — 괄호·중괄호, 가운데의 `!` 는 보통 글자다). 남는 문법 글자는 `*`·`?`·`[`·`]`·`\` 다.
 */
const GITIGNORE_SPECIAL = /[*?[\]\\]/g;

/** 한 번 알린 경로(같은 경로를 실행마다 다시 알리지 않는다). */
const warned = new Set<string>();

function warnOnce(key: string, message: string): void {
  if (!warned.has(key)) {
    warned.add(key);
    log.warn(message);
  }
}

/**
 * 절대 경로 폴더를 권한 규칙의 POSIX 꼴(앞 `/`, 끝 `/` 없음)로. Windows 는 `C:\a\b` → `/c/a/b`(Claude Code 문서: 견주기 전에 POSIX
 * 꼴로 바꾼다 — Windows 에서는 재지 않았다). 절대 경로가 아니거나 드라이브가 없는 경로(네트워크 경로 `\\server\share`), 루트면 null.
 */
function posixPathOf(dir: string, windows: boolean): string | null {
  let path: string;
  if (windows) {
    if (!win32.isAbsolute(dir)) {
      return null;
    }
    const drive = /^([A-Za-z]):\\(.*)$/.exec(win32.resolve(dir));
    if (drive === null) {
      return null;
    }
    path = `/${drive[1]!.toLowerCase()}/${drive[2]!.replaceAll('\\', '/')}`;
  } else {
    if (!posix.isAbsolute(dir)) {
      return null;
    }
    path = posix.resolve(dir);
  }
  path = path.replace(/\/+$/, '');
  return path === '' ? null : path;
}

/** 받은 경로와 링크를 푼 실제 경로(Claude Code 는 링크를 푼 경로로 견준다 — macOS `/var` → `/private/var`)의 POSIX 꼴, 겹치지 않게. */
function posixPathsOf(dir: string, windows: boolean): string[] {
  const out: string[] = [];
  for (const path of [dir, realPathOr(dir)]) {
    const p = posixPathOf(path, windows);
    if (p !== null && !out.includes(p)) {
      out.push(p);
    }
  }
  return out;
}

/**
 * **허용** 규칙의 경로(`//<절대 경로>/**`): 작업 폴더 밖 자리를 세션에 열 때 쓴다. gitignore 문법 글자(`*?[]\`)가 든 경로는 규칙을
 * 만들지 않는다 — 그 자리를 못 읽을 뿐 더 넓게 열리지는 않는다(빠지는 쪽이 안전하다). 괄호·중괄호·`!` 는 보통 글자라 그대로 연다.
 */
export function dirRules(dir: string, windows: boolean = process.platform === 'win32'): string[] {
  const paths = posixPathsOf(dir, windows);
  const out = paths.filter((p) => !p.match(GITIGNORE_SPECIAL)).map((p) => `/${p}/**`);
  if (out.length === 0) {
    warnOnce(`allow:${dir}`, `작업 폴더 밖 자리의 읽기 허용 규칙을 만들지 못해 이 자리를 세션에 열지 않습니다(경로 글자 또는 꼴): ${dir}`);
  }
  return out;
}

/**
 * **금지** 규칙의 경로: 빠지면 안 된다. gitignore 문법 글자가 든 경로는 두 꼴을 함께 만든다 — 글자 앞에 `\` 를 붙인 것과, 그 글자
 * 자리를 `?`(아무 한 글자, `/` 제외)로 바꾼 것. 뒤의 것은 같은 자리의 비슷한 이름까지 막지만(금지는 넓어도 된다), Claude Code 가
 * `\` 이스케이프를 따르지 않아도 막는다. 절대 경로 꼴을 만들 수 없으면(네트워크 경로 등) 빈 목록과 함께 경고를 남긴다.
 */
export function denyDirRules(dir: string, windows: boolean = process.platform === 'win32'): string[] {
  const out: string[] = [];
  for (const p of posixPathsOf(dir, windows)) {
    const forms =
      p.match(GITIGNORE_SPECIAL) === null ? [p] : [p.replace(GITIGNORE_SPECIAL, (c) => `\\${c}`), p.replace(GITIGNORE_SPECIAL, '?')];
    for (const form of forms) {
      const rule = `/${form}/**`;
      if (!out.includes(rule)) {
        out.push(rule);
      }
    }
  }
  if (out.length === 0) {
    warnOnce(
      `deny:${dir}`,
      `이 자리의 읽기 금지 규칙을 만들지 못했습니다(절대 경로가 아니거나 네트워크 경로) — 세션이 읽을 수 있습니다: ${dir}`,
    );
  }
  return out;
}

/**
 * 허용 목록의 **이름만 적은 파일 도구**를 작업 폴더 안으로 묶는다: `Read` → `Read(./**)` + 밖의 읽을 자리마다 `Read(//<자리>/**)`.
 * 쓰는 도구(`Edit`·`Write` …)는 작업 폴더와 쓰는 자리만. 이미 규칙이 붙은 것(`Read(./src/**)`·`Bash(git log:*)`)과 다른 도구는
 * 그대로 둔다 — 설정에 일부러 적은 경로 규칙은 사람의 선택이다.
 *
 * `./**` 는 작업 폴더 안만 허용하고 `../`·밖의 절대 경로를 거부했다(Claude Code 2.1.346, research·video smoke 실측 — core `inWorkDir`).
 * 금지 목록은 이것보다 먼저다(`.env`·홈의 비밀 자리·플랫폼 알림 폴더는 안에 있어도 막힌다).
 */
export function scopeFileTools(allowed: readonly string[] | null | undefined, scope: PathScope = {}): string[] {
  const writeRules = (scope.writeDirs ?? []).flatMap((d) => dirRules(d));
  const readRules = [...(scope.readDirs ?? []).flatMap((d) => dirRules(d)), ...writeRules];
  const out: string[] = [];
  const add = (rule: string) => {
    if (!out.includes(rule)) {
      out.push(rule);
    }
  };
  for (const tool of allowed ?? []) {
    const reads = READ_FILE_TOOLS.includes(tool);
    if (!reads && !WRITE_FILE_TOOLS.includes(tool)) {
      add(tool);
      continue;
    }
    add(`${tool}(${WORK_DIR_RULE})`);
    for (const rule of reads ? readRules : writeRules) {
      add(`${tool}(${rule})`);
    }
  }
  return out;
}
