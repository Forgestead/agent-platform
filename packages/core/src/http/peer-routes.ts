/**
 * 「떠 있는 플랫폼 찾기」의 라우트 둘. 제품이 자기 Hono 앱에 한 줄로 단다.
 *
 * - `GET /api/platforms/self`: 자기 소개(id, 이름, 버전). 다른 플랫폼의 서버가 확인하려고 부른다.
 *   꺼 둔 인스턴스(`opts.enabled` 가 false)에는 달지 않는다(404). 데모나 e2e 인스턴스가 남은 알림의 포트에 떠서
 *   진짜 제품으로 보이지 않게 하려는 것이다.
 * - `GET /api/platforms`: 표의 모든 플랫폼의 상태와 찾기가 켜졌는지(`discovery`). 화면의 전환 메뉴가 부른다.
 *   진행 중인 조회는 함께 쓰고 결과를 잠깐 둔다. 화면이 초점마다 불러도, 다른 사이트가 이 GET 을 일으켜도
 *   답 없는 포트를 제한 시간까지 기다리는 일이 겹치지 않는다.
 *
 * dev 에는 연동 상태를 주는 `GET /api/platform` 이 이미 있어 그 경로를 쓰지 않는다.
 */
import type { Env, Hono } from 'hono';

import { PLATFORMS_PATH, PLATFORM_SELF_PATH, type PlatformIdentity, type PlatformStatus, type PlatformsResponse } from '../api/peers.ts';
import { type PeerOptions, type PlatformSelf, listPlatforms, platformIdentity } from '../platform/peers.ts';

/** 목록 응답을 두는 시간 */
export const PLATFORMS_CACHE_MS = 2000;

export interface PeerRoutesDeps {
  /** 이 제품. `port` 는 실제로 연 포트다. */
  readonly self: PlatformSelf;
  /** `peerOptionsFromEnv` 로 만든 옵션. `announcePlatform` 에 넘긴 것과 같은 것을 준다. */
  readonly opts: PeerOptions;
  /** 목록 응답을 두는 시간. 0 이상의 유한한 수가 아니면 기본값({@link PLATFORMS_CACHE_MS})을 쓴다. 0 이면 두지 않는다. */
  readonly cacheMs?: number;
  /** 흐른 시간(밀리초)을 재는 시계. 시험에서 바꿔 넣는다. */
  readonly now?: () => number;
}

/** 잘못된 `self`(표에 없는 id, 범위 밖 포트)는 달 때 던진다. */
export function peerRoutes<E extends Env>(app: Hono<E>, d: PeerRoutesDeps): void {
  const identity: PlatformIdentity = platformIdentity(d.self);
  const cacheMs = d.cacheMs !== undefined && Number.isFinite(d.cacheMs) && d.cacheMs >= 0 ? d.cacheMs : PLATFORMS_CACHE_MS;
  const now = d.now ?? (() => performance.now());
  let cached: { readonly at: number; readonly platforms: PlatformStatus[] } | null = null;
  let pending: Promise<PlatformStatus[]> | null = null;

  const platforms = (): Promise<PlatformStatus[]> => {
    if (cached !== null && now() - cached.at < cacheMs) {
      return Promise.resolve(cached.platforms);
    }
    pending ??= listPlatforms(d.self, d.opts)
      .then((list) => {
        cached = { at: now(), platforms: list };
        return list;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };

  if (d.opts.enabled) {
    app.get(PLATFORM_SELF_PATH, (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(identity);
    });
  }

  app.get(PLATFORMS_PATH, async (c) => {
    const body: PlatformsResponse = { platforms: await platforms(), discovery: d.opts.enabled };
    c.header('Cache-Control', 'no-store');
    return c.json(body);
  });
}
