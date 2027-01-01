import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { realPathOr } from './real-path.ts';

/** 지금 도는 프로그램(다시 띄워야 반영되는 새 빌드가 있는지 볼 때 쓴다). */
export interface RunningProgram {
  /** 이 프로세스를 띄운 시각(밀리초) */
  readonly startedAt: number;
  /** 지금 디스크에 있는 프로그램이 만들어진(고친) 시각. 알 수 없으면 null. */
  builtAt(): number | null;
  /** 띄운 뒤 디스크의 프로그램이 바뀌었는가(다시 띄워야 반영된다). */
  changed(): boolean;
}

/** 빌드한 실행 파일로 도는가(소스 경로가 실행 파일 안의 가상 폴더 — `/$bunfs/root`, Windows `B:\~BUN\root`). */
export function isCompiled(dir: string = import.meta.dir): boolean {
  return /\$bunfs|~BUN/.test(dir);
}

/** 소스 실행에서 볼 파일: 코드와 코드가 글로 불러오는 파일(`with { type: 'text' }` — 마이그레이션 SQL·설정 틀). */
export const SOURCE_EXTENSIONS: readonly string[] = ['.ts', '.sql', '.template', '.json'];

/** {@link thisProgram} 이 소스 실행에서 볼 폴더: 폴더 하나, 폴더 목록, 또는 볼 때마다 부르는 함수. */
export type SourceDirs = string | readonly string[] | (() => readonly string[]);

/** 볼 때마다 폴더 목록을 돌려주는 함수로 바꾼다. 함수가 던지면 빈 목록이다. */
function sourceDirsOf(sourceDir: SourceDirs): () => readonly string[] {
  if (typeof sourceDir === 'function') {
    return () => {
      try {
        return sourceDir();
      } catch {
        return [];
      }
    };
  }
  const fixed = typeof sourceDir === 'string' ? [sourceDir] : [...sourceDir];
  return () => fixed;
}

/**
 * 이 프로세스. 플랫폼 관리 창의 「재시작 적용」이 쓴다(Java 는 `build/libs/dev-agent.jar` 가 JVM 시작보다 나중인지 봤다).
 * - 실행 파일로 돌면 그 파일이 띄울 때와 같은지(파일 번호·크기·고친 시각) 본다 — 시각만 보면 `mv`·`cp -p` 로 바꿔 넣은
 *   새 파일(받은 시각이 그대로 — 띄운 시각보다 앞설 수 있다)을 놓친다.
 * - 소스(`bun run src/main.ts`)로 돌면 `server/src` 의 코드·글로 불러오는 파일 중 가장 늦게 고친 것이 띄운 뒤인지 본다.
 *
 * `sourceDir` 은 소스 실행에서 볼 폴더로, 제품의 `server/src` 를 넘긴다(필수 — core 안의 기본값으로는 제품 소스의 변경을
 * 볼 수 없다). 예: `server/src/maintain/service.ts` 에서 부르면 `thisProgram(resolve(import.meta.dir, '..'))`.
 * 폴더를 여럿 주면 그중 가장 늦게 고친 시각을 본다. 소스로 돌 때 core 도 소스(`node_modules` 안의 `src`)로 읽으므로
 * core 판만 바뀐 것도 잡으려면 제품의 `src` 와 core 의 `src`(`coreSourceDir()`)를 함께 넘긴다. 못 읽는 폴더는 건너뛴다.
 * 폴더 목록 대신 함수를 주면 볼 때마다 불러 그때의 폴더를 본다(늦은 풀기: `bun link` 를 되돌려 core 자리가 바뀌어도 따라간다).
 * 함수가 던지면 그 차례는 읽은 폴더가 없는 것으로 본다(`builtAt` 은 null, `changed` 는 false).
 */
export function thisProgram(sourceDir: SourceDirs): RunningProgram {
  const startedAt = Math.round(performance.timeOrigin);
  if (isCompiled()) {
    const first = fileId(process.execPath);
    return {
      startedAt,
      builtAt: () => mtimeOf(process.execPath),
      changed: () => {
        const now = fileId(process.execPath);
        return first !== null && now !== null && now !== first;
      },
    };
  }
  const dirs = sourceDirsOf(sourceDir);
  const built = (): number | null => newestOf(dirs());
  return {
    startedAt,
    builtAt: built,
    changed: () => (built() ?? 0) > startedAt,
  };
}

/**
 * 공통 코어의 소스 폴더(`src`, 이 파일의 한 단계 위). 링크를 푼 실제 경로다(`bun link` 로 core 저장소를 링크했으면 그 저장소의 `src`).
 * 소스로 돌 때 core 판만 바뀐 것도 「재시작 필요」로 잡으려면 `thisProgram([제품 src, coreSourceDir()])` 로 넘긴다.
 * 실행 파일 안에서는 가상 폴더라 읽히지 않지만, 그때 `thisProgram` 은 폴더를 보지 않는다.
 */
export function coreSourceDir(): string {
  return realPathOr(resolve(import.meta.dir, '..'));
}

/** 폴더들 중 가장 늦게 고친 소스 파일의 시각. 하나도 못 읽으면 null. */
function newestOf(dirs: readonly string[]): number | null {
  let newest: number | null = null;
  for (const dir of dirs) {
    const t = newestMtime(dir, SOURCE_EXTENSIONS);
    if (t !== null && (newest === null || t > newest)) {
      newest = t;
    }
  }
  return newest;
}

/** 파일을 알아보는 글(장치·번호·크기·고친 시각). 못 읽으면 null. */
export function fileId(path: string): string | null {
  try {
    // NTFS 의 파일 번호는 number 로 읽으면 끝자리가 뭉개져, 바로 옆 번호의 새 파일을 같은 파일로 본다
    const s = statSync(path, { bigint: true });
    return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}`;
  } catch {
    return null;
  }
}

function mtimeOf(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/** 폴더 아래(하위 폴더 포함) `exts` 중 하나로 끝나는 파일 중 가장 늦게 고친 시각. 없거나 못 읽으면 null. */
export function newestMtime(dir: string, exts: string | readonly string[]): number | null {
  const ext = typeof exts === 'string' ? [exts] : exts;
  let newest: number | null = null;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    const path = join(dir, e.name);
    const t = e.isDirectory() ? newestMtime(path, ext) : e.isFile() && ext.some((x) => e.name.endsWith(x)) ? mtimeOf(path) : null;
    if (t !== null && (newest === null || t > newest)) {
      newest = t;
    }
  }
  return newest;
}
