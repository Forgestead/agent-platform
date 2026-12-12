import { isAbsolute, relative } from 'node:path';

import { realPath } from '@forgestead/agent-core/platform/real-path.ts';

/**
 * `path` 가 폴더 `root` 안의 있는 파일·폴더인가(링크를 푼 실제 경로로 본다 — 링크로 밖을 가리켜도 밖이다).
 * 둘 중 하나라도 없으면 false. 경로 글자로만 비교하지 않는다(core 함정: `sameFile`/`realPath`).
 */
export function isInside(root: string, path: string): boolean {
  let realRoot: string;
  let realTarget: string;
  try {
    realRoot = realPath(root);
    realTarget = realPath(path);
  } catch {
    return false;
  }
  const rel = relative(realRoot, realTarget);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}
