import { resolve } from 'node:path';

import { coreSourceDir, type RunningProgram, thisProgram } from '@forgestead/agent-core/platform/running-build.ts';

/**
 * 지금 도는 프로그램(「재시작 적용」 판정). 소스로 돌면 이 저장소의 `server/src` 와 core 의 `src` 를 함께 본다
 * (`bun install` 로 core 판만 바뀌어도 다시 띄워야 반영된다). 볼 때마다 폴더를 찾는다.
 */
export function appProgram(): RunningProgram {
  return thisProgram(() => [resolve(import.meta.dir, '..'), coreSourceDir()]);
}
