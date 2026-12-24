import { Hono } from 'hono';

import type { DeviceOverview, DevicePlatforms, PairResponse, PairStatus, PushMuted, PushState } from '../../api/mobile.ts';
import type { DeviceAuth } from '../devices/auth.ts';
import type { ConfirmService } from '../devices/confirm.ts';
import type { PairingService } from '../devices/pairing.ts';
import { HEADER_DEVICE } from '../devices/signature.ts';
import { type DeviceStore, mutedOf, subscriptionOf } from '../devices/store.ts';
import { badInput, HubError, notFound } from '../errors.ts';
import { deviceOverview } from '../overview.ts';
import { isPlatformId, type Peers } from '../peers.ts';
import type { MobileSettings } from '../settings.ts';
import type { DeviceProxy } from './proxy.ts';
import { errorResponse, notFoundResponse, readBody } from './respond.ts';
import { webAppResponse } from './web-app.ts';

/** 폰이 붙는 문의 요청 본문 상한 */
export const DEVICE_BODY_MAX = 1024 * 1024;
/** 파일 올리기(영상의 정리 노트와 자료, 개발의 사진 첨부)만 받는 더 큰 상한 */
export const UPLOAD_BODY_MAX = 30 * 1024 * 1024;
const UPLOAD_PATH = /^\/device\/p\/(?:video\/api\/projects\/\d+\/(?:materials|briefs)|dev\/api\/(?:research|workspaces)\/attach)$/;
const PAIR_BODY_MAX = 4096;
const PUSH_BODY_MAX = 4096;
const CONFIRM_BODY_MAX = 32 * 1024;
const PROXY_PREFIX = /^\/device\/p\/([a-z]+)(\/.*)?$/;

export interface DeviceAppDeps {
  readonly pairing: PairingService;
  readonly store: DeviceStore;
  readonly settings: MobileSettings;
  readonly confirm: ConfirmService;
  /** 웹 푸시 구독에 쓰는 공개 키 */
  readonly pushKey: string;
  /** 그 기기로 테스트 알림을 보낸다. 보내지 못하면 이유를 던진다 */
  readonly testPush: (id: string) => Promise<void>;
  /** 웹앱 빌드 폴더(시험에서 바꾼다) */
  readonly appDir?: string;
  readonly auth: DeviceAuth;
  readonly peers: Peers;
  readonly proxy: DeviceProxy;
}

/**
 * 폰이 붙는 문의 처리기: 웹앱 파일과 기기 API(`/device/…`)만 답한다. 관리 API 는 여기에 없다.
 * 브라우저가 Origin 을 붙여 보낸 요청은 웹앱 주소(「모바일 연동」 화면에서 정한 것)에서 온 것만 받는다. CORS 머리글은 내지 않는다.
 */
export function deviceApp(d: DeviceAppDeps): Hono {
  const app = new Hono();

  app.use('/device/*', async (c, next) => {
    const origin = c.req.header('origin');
    if (origin !== undefined && origin !== d.settings.get().publicUrl) {
      throw new HubError(
        403,
        '이 주소에서는 쓸 수 없습니다. PC의 「모바일 연동」 화면에 적힌 주소와 모바일에서 연 주소가 같은지 확인하세요.',
      );
    }
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.post('/device/pair', async (c) => {
    const body = await readBody(c.req.raw, PAIR_BODY_MAX);
    let input: Record<string, unknown>;
    try {
      input = JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;
    } catch {
      throw badInput('본문은 JSON이어야 합니다.');
    }
    if (typeof input !== 'object' || input === null) {
      throw badInput('본문은 JSON 객체여야 합니다.');
    }
    const result = d.pairing.claim({ code: input.code, name: input.name, os: input.os, publicKey: input.publicKey });
    return c.json(result satisfies PairResponse, 201);
  });

  app.get('/device/pair/status', async (c) => {
    const device = d.auth.verify(await signed(c.req.raw), { allowPending: true });
    return c.json({
      status: device.status,
      name: device.name,
      push: device.push !== null,
      passkey: d.confirm.registered(device),
      confirmRequired: d.settings.get().confirmRequired,
      pushKey: d.pushKey,
      pushMuted: device.pushMuted,
    } satisfies PairStatus);
  });

  app.get('/device/platforms', async (c) => {
    d.auth.verify(await signed(c.req.raw));
    return c.json({ platforms: await d.peers.installed() } satisfies DevicePlatforms);
  });

  app.get('/device/overview', async (c) => {
    d.auth.verify(await signed(c.req.raw));
    return c.json((await deviceOverview(d.peers, Date.now())) satisfies DeviceOverview);
  });

  /** 이 기기의 웹 푸시 구독을 맡긴다(폰에서 알림을 켰을 때) */
  app.put('/device/push', async (c) => {
    const req = await signed(c.req.raw, PUSH_BODY_MAX);
    const device = d.auth.verify(req);
    const push = subscriptionOf(jsonOf(req.body));
    if (push === null) {
      throw badInput('받을 수 없는 알림 구독입니다.');
    }
    d.store.setPush(device.id, push);
    return c.json({ enabled: true } satisfies PushState);
  });

  /** 이 기기의 구독을 지운다(폰에서 알림을 껐을 때) */
  app.delete('/device/push', async (c) => {
    const device = d.auth.verify(await signed(c.req.raw));
    d.store.setPush(device.id, null);
    return c.json({ enabled: false } satisfies PushState);
  });

  /** 이 기기로 테스트 알림을 보낸다 */
  app.post('/device/push/test', async (c) => {
    await d.testPush(d.auth.verify(await signed(c.req.raw)).id);
    return c.json({ enabled: true } satisfies PushState);
  });

  /** 이 폰에서 끌 알림 종류 */
  app.put('/device/push/muted', async (c) => {
    const req = await signed(c.req.raw, PUSH_BODY_MAX);
    const device = d.auth.verify(req);
    const muted = mutedOf((jsonOf(req.body) as { muted?: unknown } | null)?.muted);
    if (muted === null) {
      throw badInput('모르는 알림 종류입니다.');
    }
    d.store.setPushMuted(device.id, muted);
    return c.json({ muted } satisfies PushMuted);
  });

  // 본인 확인(패스키): 물음을 받고(options), 폰이 서명한 답을 보낸다
  app.post('/device/confirm/register/options', async (c) => {
    const device = d.auth.verify(await signed(c.req.raw));
    return c.json((await d.confirm.registerOptions(device)) as object);
  });
  app.post('/device/confirm/register', async (c) => {
    const req = await signed(c.req.raw, CONFIRM_BODY_MAX);
    await d.confirm.register(d.auth.verify(req), jsonOf(req.body));
    return c.json({ ok: true });
  });
  app.post('/device/confirm/verify/options', async (c) => {
    const device = d.auth.verify(await signed(c.req.raw));
    return c.json((await d.confirm.verifyOptions(device)) as object);
  });
  app.post('/device/confirm/verify', async (c) => {
    const req = await signed(c.req.raw, CONFIRM_BODY_MAX);
    await d.confirm.verify(d.auth.verify(req), jsonOf(req.body));
    return c.json({ ok: true });
  });

  app.all('/device/p/*', async (c) => {
    const url = new URL(c.req.url);
    // 큰 본문은 승인한 기기 이름으로 온 올리기만 읽는다(서명은 본문을 다 읽어야 확인할 수 있다)
    const known = d.store.get(c.req.header(HEADER_DEVICE) ?? '')?.status === 'active';
    const req = await signed(c.req.raw, known && UPLOAD_PATH.test(url.pathname) ? UPLOAD_BODY_MAX : DEVICE_BODY_MAX);
    const device = d.auth.verify(req);
    const m = PROXY_PREFIX.exec(url.pathname);
    const platform = m?.[1] ?? '';
    if (m === null || !isPlatformId(platform)) {
      throw notFound('없는 플랫폼입니다.');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      d.confirm.require(device);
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

  app.all('/device/*', notFoundResponse);
  app.all('*', async (c) => (await webAppResponse(c.req.raw, d.appDir)) ?? notFoundResponse(c));
  app.onError(errorResponse);
  return app;
}

function jsonOf(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    throw badInput('본문은 JSON이어야 합니다.');
  }
}

/** 서명 확인에 넘길 요청 꼴. 경로는 URL 이 정리한 경로와 쿼리다(웹앱도 정리된 경로로 서명한다). */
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
