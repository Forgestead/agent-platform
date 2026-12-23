/** 자동 병합 관문이 보는 범위 모양: `git diff --raw --numstat` 결과 풀기. 순수 함수만 둔다. */

/** 범위 diff 바이트 수를 세다 그치는 자리 — 넘으면 `bytes: null`(넘침 = 걸림). */
export const RANGE_BYTES_MAX = 2 * 1024 * 1024;

/** 바이트 상한 = `maxDiffLines` × 이것 — 한 줄짜리 큰 파일(압축한 JS·데이터)은 줄 수로 잡히지 않는다. */
export const BYTES_PER_LINE = 200;

/** 범위(`<merge-base>...HEAD`)의 파일 하나. */
export interface RangeFile {
  /** 저장소 기준 상대 경로(`/` 구분) */
  readonly path: string;
  /** 더한 줄·지운 줄(이진이면 0) */
  readonly added: number;
  readonly deleted: number;
  /** git 이 이진으로 본 파일(`--numstat` 의 `-`) */
  readonly binary: boolean;
  /** 어느 쪽 모드든 120000 이면 symlink, 160000 이면 gitlink(서브모듈) */
  readonly kind: 'file' | 'symlink' | 'gitlink';
  /** 실행 권한 등 파일 모드가 바뀜 — 새로 더한 실행 파일(100755)도 여기에 든다 */
  readonly modeChanged: boolean;
}

/** 범위 diff 의 모양(`GitRunner.rangeShape`). */
export interface RangeShape {
  readonly files: readonly RangeFile[];
  /** 범위 diff(`--no-color`)의 바이트 수. `RANGE_BYTES_MAX` 를 넘으면 null(넘침) */
  readonly bytes: number | null;
}

const NO_MODE = '000000';

/**
 * `git diff --raw -z --no-renames` 출력과 `git diff --numstat -z --no-renames` 출력으로 범위 모양을 만든다(순수 함수).
 * 경로는 `--raw` 순서, `--numstat` 에만 있는 경로는 뒤에(이진 여부·줄 수만 안다).
 */
export function parseRangeShape(raw: string, numstat: string, bytes: number | null): RangeShape {
  const modes = new Map<string, { kind: RangeFile['kind']; modeChanged: boolean }>();
  const order: string[] = [];
  const rawParts = raw.split('\0');
  for (let i = 0; i < rawParts.length; i++) {
    const meta = rawParts[i]!;
    if (!meta.startsWith(':')) {
      continue;
    }
    const path = (rawParts[i + 1] ?? '').replaceAll('\\', '/');
    i++;
    if (path === '') {
      continue;
    }
    const [src = NO_MODE, dst = NO_MODE] = meta.slice(1).split(' ');
    const kind: RangeFile['kind'] =
      src === '160000' || dst === '160000' ? 'gitlink' : src === '120000' || dst === '120000' ? 'symlink' : 'file';
    const modeChanged = (src !== NO_MODE && dst !== NO_MODE && src !== dst) || (src === NO_MODE && dst === '100755');
    if (!modes.has(path)) {
      order.push(path);
    }
    modes.set(path, { kind, modeChanged });
  }
  const counts = new Map<string, { added: number; deleted: number; binary: boolean }>();
  for (const line of numstat.split('\0')) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(line);
    if (m === null) {
      continue;
    }
    const path = m[3]!.replaceAll('\\', '/');
    const binary = m[1] === '-' || m[2] === '-';
    counts.set(path, { added: binary ? 0 : Number(m[1]), deleted: binary ? 0 : Number(m[2]), binary });
    if (!modes.has(path) && !order.includes(path)) {
      order.push(path);
    }
  }
  const files = order.map((path): RangeFile => {
    const mode = modes.get(path) ?? { kind: 'file' as const, modeChanged: false };
    const count = counts.get(path) ?? { added: 0, deleted: 0, binary: false };
    return { path, ...count, ...mode };
  });
  return { files, bytes };
}
