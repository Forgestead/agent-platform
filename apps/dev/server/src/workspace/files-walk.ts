import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** 폴더 훑기와 시각 읽기(목록과 스냅샷이 함께 쓴다). */

/** 스냅샷에서 건너뛰는 폴더: 저장소 내부·의존성·빌드 산출물(파일이 많고 사람이 보는 변경이 아니다). 폴더 목록에서는 .git 만 숨긴다. */
export const SNAPSHOT_SKIP: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.gradle',
  '.idea',
  'target',
  'build',
  'dist',
  '.mypy_cache',
  '.pytest_cache',
  '.ipynb_checkpoints',
]);

/**
 * 수정 시각(ms)을 정수로. 버리지 않고 반올림하는 이유: 되돌리기 사본에 이 값을 수정 시각으로 달았다가 다시 읽으면
 * 소수 변환 오차가 위아래로 조금 붙는데, 반올림이면 같은 정수로 돌아온다(버리면 1ms 아래로 떨어질 수 있다).
 */
export function millis(mtimeMs: number): number {
  return Math.round(mtimeMs);
}

/**
 * 일반 파일의 상대 경로('/' 구분)를 모은다. {@link SNAPSHOT_SKIP} 폴더는 들어가지 않고 링크는 따라가지 않는다.
 * `max` 를 넘으면 거기서 멈추고 `over`. 루트를 읽지 못하면 null, 읽지 못하는 하위 폴더(권한)는 건너뛴다.
 */
export async function walkFiles(base: string, max: number): Promise<{ files: string[]; over: boolean } | null> {
  const files: string[] = [];
  const dirs: string[] = [''];
  while (dirs.length > 0) {
    const rel = dirs.pop() as string;
    let entries: Dirent[];
    try {
      entries = await readdir(rel === '' ? base : join(base, rel), { withFileTypes: true });
    } catch {
      if (rel === '') {
        return null;
      }
      continue;
    }
    for (const e of entries) {
      const r = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (!SNAPSHOT_SKIP.has(e.name)) {
          dirs.push(r);
        }
      } else if (e.isFile()) {
        if (files.length >= max) {
          return { files, over: true };
        }
        files.push(r);
      }
    }
  }
  return { files, over: false };
}
