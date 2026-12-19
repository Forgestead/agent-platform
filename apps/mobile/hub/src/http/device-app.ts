import { Hono } from 'hono';
import type { DevicePlatforms, PairResponse, PairStatus, PushState } from '../api/hub.ts';
import type { DeviceAuth } from '../devices/auth.ts';
import type { PairingService } from '../devices/pairing.ts';
import { isPushToken, type DeviceStore } from '../devices/store.ts';
import { HubError, badInput, notFound } from '../errors.ts';
import { isPlatformId, type PeerFinder } from '../peers.ts';
import type { DeviceProxy } from './proxy.ts';
import { errorResponse, notFoundResponse, readBody } from './respond.ts';

/** 밖 리스너의 요청 본문 상한 */
export const DEVICE_BODY_MAX = 1024 * 1024;
const PAIR_BODY_MAX = 4096;
const PUSH_BODY_MAX = 1024;
const PROXY_PREFIX = /^\/device\/p\/([a-z]+)(\/.*)?$/;

export interface DeviceAppDeps {
  readonly pairing: PairingService;
  readonly store: DeviceStore;
  /** 허브 설정에서 푸시를 껐으면 false */
  readonly pushEnabled: boolean;
  readonly auth: DeviceAuth;
  readonly peers: PeerFinder;
  readonly proxy: DeviceProxy;
}

/**
 * 밖 리스너의 처리기: 기기 API(`/device/…`)만 답한다. 관리 API 는 여기에 없다.
 * 브라우저가 보낸 요청(Origin 머리글)은 거부한다 — 폰 앱은 Origin 을 보내지 않고, CORS 머리글도 내지 않는다.
 */
export function deviceApp(d: DeviceAppDeps): Hono {
  const app = new Hono();

  app.use('*', async (c, next) => {
    if (c.req.header('origin') !== undefined) {
      throw new HubError(403, '브라우저에서는 허브의 기기 API 를 부를 수 없습니다.');
    }
    await next();
  });

  app.post('/device/pair', async (c) => {
    const body = await readBody(c.req.raw, PAIR_BODY_MAX);
    let input: Record<string, unknown>;
    try {
      input = JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;
    } catch {
      throw badInput('본문은 JSON 이어야 합니다.');
    }
    if (typeof input !== 'object' || input === null) {
      throw badInput('본문은 JSON 객체여야 합니다.');
    }
    const result = d.pairing.claim({ code: input.code, name: input.name, os: input.os, publicKey: input.publicKey });
    return c.json(result satisfies PairResponse, 201);
  });

  app.get('/device/pair/status', async (c) => {
    const device = d.auth.verify(await signed(c.req.raw), { allowPending: true });
    return c.json({ status: device.status, push: device.pushToken !== null } satisfies PairStatus);
  });

  app.get('/device/platforms', async (c) => {
    d.auth.verify(await signed(c.req.raw));
    const found = await d.peers.all();
    return c.json({
      platforms: found.map((p) => ({ id: p.id, name: p.name, label: p.label, running: p.running, version: p.version })),
    } satisfies DevicePlatforms);
  });

  /** 이 기기의 푸시 토큰을 맡긴다(폰에서 알림을 켰을 때). 본문 `{ token }` */
  app.put('/device/push', async (c) => {
    const req = await signed(c.req.raw, PUSH_BODY_MAX);
    const device = d.auth.verify(req);
    if (!d.pushEnabled) {
      throw new HubError(409, 'PC 허브에서 푸시 알림을 껐습니다(MOBILE_HUB_PUSH).');
    }
    let token: unknown;
    try {
      token = (JSON.parse(new TextDecoder().decode(req.body)) as { token?: unknown }).token;
    } catch {
      throw badInput('본문은 JSON 이어야 합니다.');
    }
    if (!isPushToken(token)) {
      throw badInput('Expo 푸시 토큰이 아닙니다.');
    }
    d.store.setPushToken(device.id, token);
    return c.json({ enabled: true } satisfies PushState);
  });

  /** 이 기기의 푸시 토큰을 지운다(폰에서 알림을 껐을 때) */
  app.delete('/device/push', async (c) => {
    const device = d.auth.verify(await signed(c.req.raw));
    d.store.setPushToken(device.id, null);
    return c.json({ enabled: false } satisfies PushState);
  });

  app.all('/device/p/*', async (c) => {
    const req = await signed(c.req.raw);
    const device = d.auth.verify(req);
    const url = new URL(c.req.url);
    const m = PROXY_PREFIX.exec(url.pathname);
    const platform = m?.[1] ?? '';
    if (m === null || !isPlatformId(platform)) {
      throw notFound('없는 플랫폼입니다.');
    }
    return d.proxy.call({
      deviceId: device.id,
      platform,
      method: req.method,
      apiPath: m[2] ?? '/',
      query: url.search,
      headers: c.req.raw.headers,
      body: req.body,
      clientSignal: c.req.raw.signal,
    });
  });

  app.notFound(notFoundResponse);
  app.onError(errorResponse);
  return app;
}

/** 서명 확인에 넘길 요청 꼴. 경로는 URL 이 정리한 경로와 쿼리다(앱도 정리된 경로로 서명한다). */
async function signed(
  req: Request,
  max: number = DEVICE_BODY_MAX,
): Promise<{ method: string; pathWithQuery: string; headers: Headers; body: Uint8Array }> {
  const url = new URL(req.url);
  return {
    method: req.method.toUpperCase(),
    pathWithQuery: `${url.pathname}${url.search}`,
    headers: req.headers,
    body: await readBody(req, max),
  };
}
