import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** 검사가 볼 파일 목록. 받은 의존성과 빌드 결과, 숨은 폴더는 보지 않고 링크는 따라가지 않는다. */

const SKIP_DIRS = new Set(['node_modules', 'bower_components', 'target', 'build', 'dist', 'out', 'bin', 'vendor', 'coverage', 'venv']);
const MAX_FILES = 50_000;

/** `root` 아래 파일의 상대 경로(`/` 구분, 이름순). `maxDepth` 는 내려갈 폴더 깊이(0 = 바로 아래 파일만). */
export async function listFiles(root: string, maxDepth: number, wanted: (path: string) => boolean): Promise<string[]> {
  const out: string[] = [];
  const visit = async (rel: string, depth: number): Promise<void> => {
    const entries = await readdir(join(root, rel), { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      if (out.length >= MAX_FILES) {
        return;
      }
      const path = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        // `src/main/java/…/build` 같은 패키지 폴더는 소스다
        const skipped = e.name.startsWith('.') || (SKIP_DIRS.has(e.name) && !path.includes('src/'));
        if (!skipped && depth < maxDepth) {
          await visit(path, depth + 1);
        }
      } else if (e.isFile() && wanted(path)) {
        out.push(path);
      }
    }
  };
  await visit('', 0);
  return out;
}

/** 상대 경로의 폴더(루트면 빈 글). */
export function dirOf(path: string): string {
  const at = path.lastIndexOf('/');
  return at < 0 ? '' : path.slice(0, at);
}
