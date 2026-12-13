/**
 * 「떠 있는 플랫폼 찾기」의 라우트 둘. 제품이 자기 Hono 앱에 한 줄로 단다.
 *
 * - `GET /api/platforms/self`: 자기 소개(id, 이름, 버전). 다른 플랫폼의 서버가 확인하려고 부른다.
 * - `GET /api/platforms`: 표의 모든 플랫폼의 상태. 화면의 전환 메뉴가 부른다.
 *
 * dev 에는 연동 상태를 주는 `GET /api/platform` 이 이미 있어 그 경로를 쓰지 않는다.
 */
import type { Hono } from 'hono';

import { PLATFORMS_PATH, PLATFORM_SELF_PATH, type PlatformIdentity, type PlatformsResponse } from '../api/peers.ts';
import { type PeerOptions, type PlatformSelf, listPlatforms, platformIdentity } from '../platform/peers.ts';

export interface PeerRoutesDeps {
  /** 이 제품. `port` 는 실제로 연 포트다. */
  readonly self: PlatformSelf;
  /** `peerOptionsFromEnv` 로 만든 옵션. `announcePlatform` 에 넘긴 것과 같은 것을 준다. */
  readonly opts: PeerOptions;
}

export function peerRoutes(app: Hono, d: PeerRoutesDeps): void {
  // 기동 때 한 번 확인한다(표에 없는 id 면 여기서 던진다)
  const identity: PlatformIdentity = platformIdentity(d.self);

  app.get(PLATFORM_SELF_PATH, (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(identity);
  });

  app.get(PLATFORMS_PATH, async (c) => {
    const body: PlatformsResponse = { platforms: await listPlatforms(d.self, d.opts) };
    c.header('Cache-Control', 'no-store');
    return c.json(body);
  });
}
