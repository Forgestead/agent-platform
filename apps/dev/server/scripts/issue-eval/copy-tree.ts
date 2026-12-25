import { cpSync } from 'node:fs';
import { basename } from 'node:path';

const NOT_COPIED = new Set(['.git', 'node_modules', 'target', 'dist']);

/** git 과 만들어진 폴더를 뺀 내용을 `to` 에 덮어 쓴다. */
export function copyTree(from: string, to: string): void {
  // Bun 은 filter 를 주면 force 를 적어야 있던 파일을 덮는다.
  cpSync(from, to, { recursive: true, force: true, filter: (f) => f === from || !NOT_COPIED.has(basename(f)) });
}
