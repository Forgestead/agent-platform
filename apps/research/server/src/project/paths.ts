import { existsSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { realPath } from '@forgestead/agent-core/platform/real-path.ts';

/**
 * 프로젝트 폴더 안의 경로인가를 **실제 경로**(링크를 푼 것)로 본다. 링크로 밖을 가리키는 파일, `..` 로 나가는 경로는 밖이다.
 * 아직 없는 경로(쓰려는 파일)는 가장 가까운 있는 조상의 실제 경로에 남은 부분을 붙여 본다.
 *
 * @returns 안이면 실제 경로(없는 파일이면 붙인 경로), 밖이면 null
 */
export function insideRoot(root: string, path: string): string | null {
  const realRoot = realPath(root);
  const target = isAbsolute(path) ? path : resolve(root, path);
  const real = realOrAncestor(target);
  const rel = relative(realRoot, real);
  if (rel === '') {
    return real;
  }
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return null;
  }
  return real;
}

/** 프로젝트 폴더 기준 상대 경로(`/` 구분). 안이 아니면 null. */
export function relativeInside(root: string, path: string): string | null {
  const real = insideRoot(root, path);
  if (real === null) {
    return null;
  }
  return relative(realPath(root), real).split(sep).join('/');
}

function realOrAncestor(path: string): string {
  if (existsSync(path)) {
    return realPath(path);
  }
  const parent = dirname(path);
  if (parent === path) {
    return path;
  }
  return join(realOrAncestor(parent), basename(path));
}
