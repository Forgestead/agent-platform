import { existsSync, readdirSync, readFileSync, type Stats, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { realPath } from '@forgestead/agent-core/platform/real-path.ts';

import type {
  BrowseItem,
  BrowseResult,
  Crumb,
  FileDiffResult,
  FileResult,
  GitDiffResult,
  TreeItem as ListItem,
  TreeResult as ListResult,
} from '../api/workspace.ts';
import { millis, walkFiles } from './files-walk.ts';

/** 응답 모양은 화면과 함께 쓰는 `api/workspace.ts` 에 있다. */
export type { BrowseItem, BrowseResult, Crumb, FileDiffResult, FileResult, GitDiffResult, ListItem, ListResult };

/**
 * 작업 공간 폴더 보기(읽기 전용): 폴더 한 단계 목록, 파일 내용, git 변경분, 그리고 요청 전후의 파일 스냅샷 비교(이번 차례에 바뀐 파일).
 * 모든 경로는 작업 공간 루트 기준 상대 경로('/' 구분)로 받고, {@link resolveInside} 가 루트 밖으로 나가는 경로
 * (.. · 절대 경로 · 바깥을 가리키는 링크)를 막는다. 화면에 돌려주는 경로도 OS 와 무관하게 '/' 로 잇는다.
 * Java `WorkspaceFiles` 를 옮긴 것이다 — 반환 키·문구·상한은 같다(화면이 그대로 읽는다 — 모양은 `api/workspace.ts`).
 */

export const MAX_LIST = 1_000;

export const MAX_NAMES = 20_000;

export const MAX_TEXT_BYTES = 1_500_000;

export const MAX_IMAGE_BYTES = 20_000_000;

/**
 * 루트 안의 경로로 풀어 준다(링크를 풀지 않은 절대 경로). 빈 값은 루트 자신. 루트를 벗어나면 {@link InputError}.
 * 앞의 '/'·'\' 는 떼고 상대 경로로 본다. 안쪽에서 끝나는 `..`(`a/b/..`)는 받는다.
 * 링크 확인은 실제 경로로 한다: 그 경로가 있으면 그것, 없으면 가장 가까운 있는 상위 폴더의 실제 경로가 루트의 실제 경로 안이어야 한다
 * (바깥을 가리키는 폴더 링크 아래의 아직 없는 파일도 막는다 — 되돌리기가 그 자리에 파일을 만들 수 있다).
 */
export function resolveInside(root: string, rel: string | null | undefined): string {
  let r = (rel ?? '').trim().replaceAll('\\', '/');
  while (r.startsWith('/')) {
    r = r.slice(1);
  }
  if (r.includes('\0')) {
    throw new InputError(`경로를 읽을 수 없습니다: ${rel ?? ''}`);
  }
  // ':' 는 Windows 의 드라이브 글자·대체 데이터 스트림(`a.txt:s`)이다. 유닉스에서는 평범한 파일 이름 글자라 막지 않는다
  if (isAbsolute(r) || (process.platform === 'win32' && r.includes(':'))) {
    throw new InputError('작업 공간 안의 상대 경로만 볼 수 있습니다.');
  }
  const base = resolve(root);
  const p = resolve(base, r);
  if (!within(base, p)) {
    throw new InputError('작업 공간 밖의 경로입니다.');
  }
  const existing = nearestExisting(p, base);
  if (existing === null || existing === base) {
    return p; // 루트가 없거나(부르는 쪽이 「없습니다」로 답한다) 루트 자신까지 올라왔다
  }
  let inside: boolean;
  try {
    inside = within(realPath(base), realPath(existing));
  } catch {
    throw new InputError(`경로를 열 수 없습니다: ${rel ?? ''}`);
  }
  if (!inside) {
    throw new InputError('작업 공간 밖을 가리키는 링크입니다.');
  }
  return p;
}

/** 루트 기준 상대 경로('/' 구분). */
export function relPath(root: string, p: string): string {
  return relative(resolve(root), resolve(p)).split(sep).join('/');
}

/** `target` 이 `base` 자신이거나 그 안인가(경로 글자 기준 — 실제 경로로 보려면 둘 다 {@link realPath} 로 바꿔 넘긴다). */
function within(base: string, target: string): boolean {
  const r = relative(base, target);
  return r === '' || (r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r));
}

/** `p` 또는 그 상위 중 실제로 있는 가장 가까운 것(`base` 에서 멈춘다). `base` 도 없으면 null. */
function nearestExisting(p: string, base: string): string | null {
  let cur = p;
  while (!existsSync(cur)) {
    if (cur === base) {
      return null;
    }
    const up = dirname(cur);
    if (up === cur) {
      return null;
    }
    cur = up;
  }
  return cur;
}

/** 폴더 한 단계: 폴더 먼저, 이름순. `.git` 은 숨긴다. 링크는 따라가서 보여 준다(바깥을 가리키면 펼칠 때 {@link resolveInside} 가 막는다). */
export function list(root: string, rel: string | null | undefined): ListResult {
  const dir = resolveInside(root, rel);
  if (!isDirectory(dir)) {
    throw new InputError(`폴더가 없습니다: ${rel ?? ''}`);
  }
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    throw new InputError(`폴더를 읽을 수 없습니다: ${rel ?? ''}`);
  }
  const items: ListItem[] = [];
  let more = false;
  for (const name of names) {
    if (name === '.git') {
      continue;
    }
    if (items.length >= MAX_LIST) {
      more = true;
      break;
    }
    const p = join(dir, name);
    let st: Stats;
    try {
      st = statSync(p);
    } catch {
      continue; // 깨진 링크 등
    }
    const isDir = st.isDirectory();
    items.push({ name, path: relPath(root, p), dir: isDir, size: isDir ? 0 : st.size, mtime: millis(st.mtimeMs) });
  }
  items.sort((a, b) => (a.dir === b.dir ? compareText(a.name.toLowerCase(), b.name.toLowerCase()) : a.dir ? -1 : 1));
  return { dir: relPath(root, dir), items, more };
}

/** 화면에 그림으로 보여 줄 수 있는 형식의 MIME(아니면 null). svg 는 스크립트를 담을 수 있어 그림으로 내보내지 않는다(글로 본다). */
export function imageType(name: string): string | null {
  const n = name.toLowerCase();
  if (n.endsWith('.png')) {
    return 'image/png';
  }
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (n.endsWith('.gif')) {
    return 'image/gif';
  }
  if (n.endsWith('.webp')) {
    return 'image/webp';
  }
  return null;
}

/**
 * 파일 내용. 글이면 `text`, 그림이면 `image`(바이트는 raw 로), 너무 크면 `tooBig`, 글이 아니면 `binary`.
 * `ifMtime` 이 지금 수정 시각과 같으면 내용을 싣지 않고 `unchanged`(화면의 주기 갱신용).
 */
export function read(root: string, rel: string | null | undefined, ifMtime: number): FileResult {
  const p = resolveInside(root, rel);
  const st = statOrNull(p);
  if (st === null || !st.isFile()) {
    throw new InputError(`파일이 없습니다: ${rel ?? ''}`);
  }
  const mtime = millis(st.mtimeMs);
  const out: FileResult = { path: relPath(root, p), name: basename(p), size: st.size, mtime };
  if (ifMtime > 0 && ifMtime === mtime) {
    return { ...out, unchanged: true };
  }
  if (imageType(out.name) !== null) {
    return { ...out, image: true };
  }
  if (st.size > MAX_TEXT_BYTES) {
    return { ...out, tooBig: true };
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(p);
  } catch {
    throw new InputError(`파일을 읽을 수 없습니다: ${rel ?? ''}`);
  }
  if (isBinary(bytes)) {
    return { ...out, binary: true };
  }
  return { ...out, text: bytes.toString('utf8') };
}

/**
 * 그림 파일의 경로(화면의 raw 응답용 — Java `WorkspaceService.image`). 그림 형식(png·jpg·gif·webp)이 아니거나
 * {@link MAX_IMAGE_BYTES} 를 넘으면 {@link InputError}. 응답의 Content-Type 은 {@link imageType}.
 */
export function imageFile(root: string, rel: string | null | undefined): string {
  const p = resolveInside(root, rel);
  const st = statOrNull(p);
  if (st === null || !st.isFile() || imageType(basename(p)) === null || st.size > MAX_IMAGE_BYTES) {
    throw new InputError(`볼 수 있는 그림 파일이 아닙니다: ${rel ?? ''}`);
  }
  return p;
}

/** 앞머리(8,000바이트)에 NUL 바이트가 있으면 글이 아니다. */
export function isBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8000);
  for (let i = 0; i < n; i++) {
    if (bytes[i] === 0) {
      return true;
    }
  }
  return false;
}

/**
 * 폴더 전체의 파일 경로(상대 경로, 대소문자 무시 경로순). 화면의 「파일 찾기」가 한 번 받아 두고 이름으로 거른다.
 * 의존성·빌드 폴더는 스냅샷과 같은 기준으로 건너뛰고, {@link MAX_NAMES} 를 넘으면 거기까지만(`more=true`).
 */
export async function names(root: string): Promise<{ files: string[]; more: boolean }> {
  const walked = await walkFiles(resolve(root), MAX_NAMES);
  if (walked === null) {
    throw new InputError('폴더를 읽을 수 없습니다.');
  }
  return { files: walked.files.sort((a, b) => compareText(a.toLowerCase(), b.toLowerCase())), more: walked.over };
}

/** Java `String.compareTo` 와 같은 순서(UTF-16 코드 단위). `localeCompare` 는 순서가 달라 쓰지 않는다. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function statOrNull(p: string): Stats | null {
  try {
    return statSync(p);
  } catch {
    return null;
  }
}

export function isDirectory(p: string): boolean {
  return statOrNull(p)?.isDirectory() ?? false;
}

export function isFile(p: string): boolean {
  return statOrNull(p)?.isFile() ?? false;
}
