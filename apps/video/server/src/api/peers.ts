/**
 * 위 막대 「플랫폼 전환」 메뉴의 응답 모양. 서버의 `GET /api/platforms`(core `http/peer-routes.ts`)와 화면이 함께 쓴다.
 * 플랫폼 표(`PLATFORMS`: dev, research, video 의 이름과 라벨)와 타입은 core `api/peers.ts` 에 있고 여기서 다시 내보낸다.
 * 그 파일은 아무것도 가져오지 않는다. 그래서 화면 묶음에 서버 코드가 딸려 가지 않는다(`test/api-contract.test.ts`).
 * 화면이 이 파일을 읽으므로 화면의 빌드, 타입 검사, 시험은 `server/` 의 의존 설치(`bun install`)가 먼저다.
 */
export type { PlatformId, PlatformsResponse, PlatformStatus } from '@forgestead/agent-core/api/peers.ts';
export { PLATFORMS, PLATFORMS_PATH } from '@forgestead/agent-core/api/peers.ts';
