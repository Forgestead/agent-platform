import { Hono } from 'hono';
import QRCode from 'qrcode';

import type { DeviceView, MobileStatus, PairingStarted, TailscaleResult, TailscaleView } from '../../api/mobile.ts';
import type { ConfirmService } from '../devices/confirm.ts';
import type { PairingService } from '../devices/pairing.ts';
import type { Device, DeviceStore } from '../devices/store.ts';
import { badInput, HubError, notFound } from '../errors.ts';
import type { Peers } from '../peers.ts';
import type { MobileSettings } from '../settings.ts';
import type { Tailscale } from '../tailscale.ts';
import { errorResponse, notFoundResponse, readBody } from './respond.ts';
import { appBuilt } from './web-app.ts';

const SETTINGS_BODY_MAX = 4096;
const TAILSCALE_APP = 'https://tailscale.com/download';

function qr(url: string): Promise<string> {
  return QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
}

export interface ManageDeps {
  readonly store: DeviceStore;
  readonly settings: MobileSettings;
  readonly pairing: PairingService;
  readonly confirm: ConfirmService;
  readonly peers: Peers;
  readonly problem: string | null;
  /** Tailscale 상태와 연결(시험은 가짜) */
  readonly tailscale: Pick<Tailscale, 'connect' | 'view'>;
  /** 그 기기로 테스트 알림을 보낸다. 보내지 못하면 이유를 던진다 */
  readonly testPush: (id: string) => Promise<void>;
  readonly appDir?: string;
}

/**
 * 「모바일 연동」 화면의 관리 API. 틀의 `/api/mobile` 에 붙는다. 접근 확인과, 상태를 바꾸는 요청은 화면에서만 받는 검사는
 * 틀(`src/http/app.ts`)이 `/api/*` 에 함께 건다. 폰이 붙는 문(`device-app.ts`)에는 붙이지 않는다.
 */
export function manageApp(d: ManageDeps): Hono {
  const app = new Hono();

  const view = (x: Device): DeviceView => ({
    id: x.id,
    name: x.name,
    os: x.os,
    status: x.status,
    verifyCode: x.verifyCode,
    createdAt: x.createdAt,
    approvedAt: x.approvedAt,
    lastSeenAt: x.lastSeenAt,
    push: x.push !== null,
    lastPush: x.lastPush,
    passkey: d.confirm.registered(x),
  });

  app.get('/', async (c) => {
    d.pairing.sweep();
    const s = d.settings.get();
    return c.json({
      publicUrl: s.publicUrl,
      problem: d.problem,
      confirmRequired: s.confirmRequired,
      appBuilt: appBuilt(d.appDir),
      platforms: await d.peers.installed(),
      devices: d.store.list().map(view),
    } satisfies MobileStatus);
  });

  app.patch('/settings', async (c) => {
    let patch: unknown;
    try {
      patch = JSON.parse(new TextDecoder().decode(await readBody(c.req.raw, SETTINGS_BODY_MAX)));
    } catch (e) {
      throw e instanceof HubError ? e : badInput('본문은 JSON이어야 합니다.');
    }
    if (typeof patch !== 'object' || patch === null) {
      throw badInput('본문은 JSON 객체여야 합니다.');
    }
    d.settings.update(patch);
    return c.json({ ok: true, result: '저장했습니다.' });
  });

  app.get('/tailscale', async (c) => {
    return c.json((await d.tailscale.view(d.settings.get().publicUrl)) satisfies TailscaleView);
  });

  // 폰 카메라로 읽어 폰용 앱을 받는 QR. 그 주소가 iPhone 과 Android 를 가른다
  app.get('/tailscale/app.svg', async (c) => {
    return c.body(await qr(TAILSCALE_APP), 200, { 'Content-Type': 'image/svg+xml' });
  });

  app.post('/tailscale', async (c) => {
    const result = await d.tailscale.connect();
    if (result.ok) {
      d.settings.update({ publicUrl: result.publicUrl });
    }
    return c.json(result satisfies TailscaleResult);
  });

  app.post('/pairings', async (c) => {
    const started = d.pairing.start();
    const { publicUrl } = d.settings.get();
    const url = publicUrl === null ? null : `${publicUrl}/#pair=${started.code}`;
    const svg = url === null ? null : await qr(url);
    return c.json({ code: started.code, url, svg, expiresAt: started.expiresAt } satisfies PairingStarted, 201);
  });

  app.post('/devices/:id/approve', (c) => {
    return c.json(view(d.pairing.approve(c.req.param('id'))));
  });

  app.post('/devices/:id/push/test', async (c) => {
    await d.testPush(c.req.param('id'));
    return c.json({ ok: true, result: '테스트 알림을 보냈습니다.' });
  });

  app.delete('/devices/:id/passkey', (c) => {
    if (!d.confirm.reset(c.req.param('id'))) {
      throw notFound('기기가 없습니다.');
    }
    return c.json({ ok: true, result: '본인 확인을 초기화했습니다.' });
  });

  app.delete('/devices/:id', (c) => {
    d.pairing.remove(c.req.param('id'));
    return c.json({ ok: true, result: '기기를 삭제했습니다.' });
  });

  app.notFound(notFoundResponse);
  app.onError(errorResponse);
  return app;
}
