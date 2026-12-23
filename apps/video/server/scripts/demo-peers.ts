import { isAbsolute, join } from 'node:path';

import type { PeerOptions } from '@forgestead/agent-core/platform/peers.ts';

/** 시연에서 전환 메뉴를 확인할 알림 폴더(절대 경로)를 주는 환경변수. */
export const DEMO_RUN_DIR = 'VIDEO_AGENT_DEMO_RUN_DIR';

/**
 * 시연 서버(`bun run demo`)의 플랫폼 찾기. 시연은 사람이 쓰는 인스턴스가 아니라 기본으로 끈다. `FORGESTEAD_*` 는 보지 않는다.
 * 끈 시연은 사용자의 알림 폴더(`~/.forgestead/run`)를 읽지 않고, 자기 소개(`GET /api/platforms/self`)도 달지 않는다.
 * `VIDEO_AGENT_DEMO_RUN_DIR` 에 임시 폴더(절대 경로)를 주면(전환 메뉴 화면 확인용) 켠다: 그 폴더만 읽어 다른 제품을 찾고,
 * 자기 소개에 `video` 로 답한다. 알림 파일은 쓰지 않는다(`main.ts` 만 알린다). 사용자의 실제 폴더를 주지 않는다.
 */
export function demoPeers(env: Readonly<Record<string, string | undefined>>, home: string): PeerOptions {
  const dir = env[DEMO_RUN_DIR]?.trim() ?? '';
  return dir !== '' && isAbsolute(dir) ? { runDir: dir, enabled: true } : { runDir: join(home, 'run'), enabled: false };
}
