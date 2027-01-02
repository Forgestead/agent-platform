/**
 * 통합 화면이 만든 에이전트와 팀을 플랫폼이 읽는 자리(`<runDir>/agents.json`). 통합 화면만 쓰고, 플랫폼은 새 작업을 시작할 때 읽는다.
 *
 * - 기본 에이전트까지 모두 적는다. 플랫폼과 통합 화면의 버전이 달라도 팀이 가리키는 에이전트를 찾을 수 있게.
 * - 배분(`auto/pace.ts`)과 달리 통합 화면이 꺼져도 쓸 수 있다. 사람이 정한 값이라 시간이 지나도 틀리지 않는다.
 * - 알림 폴더에 두는 까닭은 배분과 같다: 플랫폼의 Claude 세션이 읽거나 쓰지 못하는 자리다. 지침은 프롬프트가 되므로 세션이 바꾸면 안 된다.
 */
import { join } from 'node:path';

import type { TeamBook } from '../api/teams.ts';
import { log } from '../log.ts';
import { runDirUsable, writeFileAtomic } from '../platform/peer-file.ts';
import { readSmallJson } from '../platform/small-json.ts';
import { BUILTIN_AGENTS } from './builtin.ts';
import { salvageBook } from './parse.ts';

/** 상한을 꽉 채운 것(에이전트 100개, 팀 50개의 한글)도 이보다 작다. */
const MAX_BYTES = 4 * 1024 * 1024;

export function teamsFile(runDir: string): string {
  return join(runDir, 'agents.json');
}

/** 통합 화면이 쓴다. 구역은 화면에서 모아 보는 것일 뿐이라 적지 않는다. 폴더를 믿을 수 없으면 쓰지 않고 false. */
export async function writeTeams(runDir: string, book: TeamBook): Promise<boolean> {
  if (!runDirUsable(runDir)) {
    return false;
  }
  await writeFileAtomic(teamsFile(runDir), `${JSON.stringify({ agents: [...BUILTIN_AGENTS, ...book.agents], teams: book.teams })}\n`);
  return true;
}

/** 기본 에이전트까지 든 에이전트와 팀. 파일이 없거나 읽을 수 없으면 null(플랫폼은 지금 방식대로 일한다). 던지지 않는다. */
export function readTeams(runDir: string): TeamBook | null {
  const raw = runDirUsable(runDir) ? readSmallJson(teamsFile(runDir), MAX_BYTES) : null;
  return raw === null ? null : salvageBook(raw, (why) => log.warn(`팀 파일에서 읽지 못한 항목을 건너뜁니다: ${why}`), true);
}
