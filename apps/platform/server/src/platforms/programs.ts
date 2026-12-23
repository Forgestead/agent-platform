import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { isWindows } from '@forgestead/agent-core/platform/os.ts';

/** 플랫폼 하나를 띄우는 명령. `cwd` 가 그 플랫폼의 홈(DB, `.env`)이 된다. */
export interface Program {
  readonly command: readonly string[];
  readonly cwd: string;
}

/** 설치되어 있으면 띄우는 명령을, 아니면 null 을 준다. */
export type FindProgram = (id: PlatformId) => Program | null;

/** 설치한 플랫폼의 폴더(`<dir>/<id>`). 실행 파일이 있고, 그 플랫폼의 홈(DB, `.env`)이기도 하다. `dir` 는 `Config.platformsDir` 다 */
export function platformHome(dir: string, id: PlatformId): string {
  return join(dir, id);
}

export function installedExe(dir: string, id: PlatformId): string {
  return join(platformHome(dir, id), `${id}-agent${isWindows() ? '.exe' : ''}`);
}

/**
 * 설치된 플랫폼 찾기. `<dir>/<id>/` 의 실행 파일이 먼저이고, 소스에서 띄운 틀은 저장소의 `apps/<id>/server` 도 본다.
 * `sourceRoot` 는 저장소의 `apps` 폴더(실행 파일로 뜬 틀이면 null).
 */
export function findPrograms(dir: string, sourceRoot: string | null): FindProgram {
  return (id) => {
    const exe = installedExe(dir, id);
    if (existsSync(exe)) {
      return { command: [exe], cwd: platformHome(dir, id) };
    }
    const source = sourceRoot === null ? null : join(sourceRoot, id, 'server');
    return source !== null && existsSync(join(source, 'src', 'main.ts'))
      ? { command: [process.execPath, '--no-env-file', 'run', 'src/main.ts'], cwd: source }
      : null;
  };
}
