import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { realPath } from '@forgestead/agent-core/platform/real-path.ts';

import type { FileNode } from '../api/harness.ts';
import { insideRoot } from '../project/paths.ts';

/** 화면의 파일 목록과 보기(연구 폴더 본체, 읽기만). */

/** 화면 파일 목록에서 숨기는 이름. */
const HIDDEN = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.DS_Store', '.idea', '.gradle', 'build', '.pytest_cache']);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

export function studyFiles(root: string, dir: string): FileNode[] {
  const abs = inside(root, dir);
  const base = realPath(root);
  return readdirSync(abs, { withFileTypes: true })
    .filter((d) => !HIDDEN.has(d.name))
    .map((d) => {
      const path = relative(base, join(abs, d.name)).split(sep).join('/');
      const isDir = d.isDirectory();
      return { name: d.name, path, dir: isDir, size: isDir ? null : statSync(join(abs, d.name)).size };
    })
    .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
}

export function studyFile(root: string, path: string): { path: string; text: string | null; size: number; binary: boolean } {
  const abs = inside(root, path);
  const size = statSync(abs).size;
  if (size > MAX_FILE_BYTES) {
    return { path, text: null, size, binary: false };
  }
  const buf = readFileSync(abs);
  const binary = buf.subarray(0, 8000).includes(0);
  return { path, text: binary ? null : buf.toString('utf8'), size, binary };
}

/** 연구 폴더 안의 경로만(`..`, 절대 경로, 숨긴 폴더 거부). */
function inside(root: string, rel: string): string {
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (clean.split('/').some((p) => p === '..' || HIDDEN.has(p))) {
    throw new InputError('연구 폴더 안의 경로만 볼 수 있습니다.');
  }
  // 실제 경로로 확인한다(폴더 밖을 가리키는 링크 거부).
  const abs = clean === '' ? insideRoot(root, '.') : insideRoot(root, clean);
  if (abs === null) {
    throw new InputError('연구 폴더 안의 경로만 볼 수 있습니다.');
  }
  if (!existsSync(abs)) {
    throw new InputError(`없는 경로입니다: ${clean}`);
  }
  return abs;
}
