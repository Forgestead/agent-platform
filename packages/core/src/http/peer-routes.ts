/**
 * 「떠 있는 플랫폼 찾기」의 라우트 둘. 제품이 자기 Hono 앱에 한 줄로 단다.
 *
 * - `GET /api/platforms/self`: 자기 소개(id, 이름, 버전). 다른 플랫폼의 서버가 확인하려고 부른다.
 *   `?nonce=<16진수 32자>` 가 오면 자기가 쓴 알림의 토큰으로 만든 증명(`proof`)을 더한다. 틀린 꼴의 nonce 는 400 이다.
 *   nonce 가 없으면(0.1.2 가 묻는 호출) 예전 모양 그대로 답한다.
 *   꺼 둔 인스턴스(`opts.enabled` 가 false)에는 달지 않는다(404). 데모나 e2e 인스턴스가 남은 알림의 포트에 떠서
 *   진짜 제품으로 보이지 않게 하려는 것이다.
 * - `GET /api/platforms`: 표의 모든 플랫폼의 상태와 찾기가 켜졌는지(`discovery`). 화면의 전환 메뉴가 부른다.
 *   진행 중인 조회는 함께 쓰고 결과를 잠깐 둔다. 화면이 초점마다 불러도, 다른 사이트가 이 GET 을 일으켜도
 *   답 없는 포트를 제한 시간까지 기다리는 일이 겹치지 않는다. 다만 그동안 알림 파일이 사라졌거나 바뀌었거나 그 pid 가
 *   죽었으면 둔 결과를 쓰지 않고 다시 확인한다(꺼진 제품이 메뉴에 링크로 남지 않게. 파일 확인은 싸다).
 *
 * dev 에는 연동 상태를 주는 `GET /api/platform` 이 이미 있어 그 경로를 쓰지 않는다.
 */
import type { Env, Hono } from 'hono';

import {
  PLATFORM_SELF_PATH,
  type PlatformIdentity,
  PLATFORMS,
  PLATFORMS_PATH,
  type PlatformsResponse,
  type PlatformStatus,
} from '../api/peers.ts';
import { pidAlive, readAnnouncement } from '../platform/peer-file.ts';
import { isNonce, NONCE_PARAM } from '../platform/peer-proof.ts';
import { listPlatforms, type PeerOptions, platformIdentity, type PlatformSelf, selfIdentity } from '../platform/peers.ts';

/** 목록 응답을 두는 시간 */
export const PLATFORMS_CACHE_MS = 2000;

export interface PeerRoutesDeps {
  /**
   * 이 제품. `port` 는 실제로 연 포트다. `announcePlatform` 에 넘긴 것과 같은 것을 준다.
   * 포트가 다르면 자기 알림을 알아보지 못해 증명 없이 답하고, 다른 제품에 꺼짐으로 보인다(0.1.3 부터).
   */
  readonly self: PlatformSelf;
  /**
   * `peerOptionsFromEnv` 로 만든 옵션. `announcePlatform` 에 넘긴 것과 같은 것을 준다.
   * 알림 폴더(`runDir`)가 다르면 자기 알림을 찾지 못해 위와 같이 꺼짐으로 보인다.
   */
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
  let cached: { readonly at: number; readonly marks: string; readonly platforms: PlatformStatus[] } | null = null;
  let pending: Promise<PlatformStatus[]> | null = null;

  const platforms = (): Promise<PlatformStatus[]> => {
    if (pending !== null) {
      return pending;
    }
    // 조회 전에 잰다. 조회하는 동안 알림이 바뀌면 다음 요청에서 어긋나 다시 확인한다
    const marks = announcementMarks(d.self, d.opts);
    if (cached !== null && now() - cached.at < cacheMs && cached.marks === marks) {
      return Promise.resolve(cached.platforms);
    }
    pending = listPlatforms(d.self, d.opts)
      .then((list) => {
        cached = { at: now(), marks, platforms: list };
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
      const nonces = c.req.queries(NONCE_PARAM);
      if (nonces === undefined) {
        // 0.1.2 가 묻는 호출: 예전 모양 그대로
        return c.json(identity);
      }
      const nonce = nonces.length === 1 ? nonces[0] : undefined;
      if (!isNonce(nonce)) {
        return c.text('nonce 는 16진수 소문자 32자 하나여야 합니다.', 400);
      }
      return c.json(selfIdentity(d.self, d.opts, nonce));
    });
  }

  app.get(PLATFORMS_PATH, async (c) => {
    const body: PlatformsResponse = { platforms: await platforms(), discovery: d.opts.enabled };
    c.header('Cache-Control', 'no-store');
    return c.json(body);
  });
}

/**
 * 다른 제품들의 알림 상태를 글 하나로 잰다: 알림이 없으면 `<id>:-`, 있으면 pid, 포트, 토큰, 증명 표시, pid 가 살아 있는지.
 * 토큰이 든 이 글은 비교에만 쓰고 응답이나 로그에 내지 않는다.
 * 둔 목록을 만들 때의 값과 다르면(파일이 사라짐, 바뀜, 새로 생김, pid 가 죽음) 둔 목록을 쓰지 않는다.
 * 찾기가 꺼졌으면 읽지 않는다(목록도 파일을 보지 않는다).
 */
function announcementMarks(self: PlatformSelf, opts: PeerOptions): string {
  if (!opts.enabled) {
    return '';
  }
  return PLATFORMS.filter((p) => p.id !== self.id)
    .map((p) => {
      const a = readAnnouncement(p.id, opts.runDir);
      return a === null ? `${p.id}:-` : `${p.id}:${a.pid}:${a.port}:${a.token ?? '-'}:${a.proof ? 'p' : '-'}:${pidAlive(a.pid) ? 1 : 0}`;
    })
    .join(' ');
}
