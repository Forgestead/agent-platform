import { ENV_PEERS, ENV_RUN_DIR, type PeerOptions, type PlatformSelf, peerOptionsFromEnv } from '@forgestead/agent-core/platform/peers.ts';

/**
 * 떠 있는 플랫폼 찾기(상단바 「플랫폼 전환」 메뉴)의 설정. 키 둘은 세 제품(Dev, Research, Video Agent)이 같이 쓴다.
 * 알림 파일을 쓰고 찾는 규칙은 core `platform/peers.ts` 에 있다.
 *
 * - `FORGESTEAD_RUN_DIR`: 뜬 제품이 자기 주소를 적는 알림 폴더(절대 경로). 비우면 `~/.forgestead/run`.
 * - `FORGESTEAD_PEERS`: `off`(`false`, `no`, `0`)면 알리지도 찾지도 않는다. 시험과 화면 확인 인스턴스가 쓴다.
 */
export const PEER_ENV_KEYS = { runDir: ENV_RUN_DIR, peers: ENV_PEERS } as const;

/** `get` 은 OS 환경이 `.env` 보다 먼저인 설정 읽기다(빈 값은 null). */
export function peersConfig(get: (key: string) => string | null): PeerOptions {
  return peerOptionsFromEnv({
    [ENV_RUN_DIR]: get(ENV_RUN_DIR) ?? undefined,
    [ENV_PEERS]: get(ENV_PEERS) ?? undefined,
  });
}

/** 이 제품의 자기 소개. `port` 는 설정값이 아니라 실제로 연 포트다. */
export function researchSelf(version: string, port: number): PlatformSelf {
  return { id: 'research', version, port };
}
