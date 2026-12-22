import { Hono } from 'hono';
import QRCode from 'qrcode';
import { checkAccess, fromPage, type AccessRules } from '@forgestead/agent-core/http/access-control.ts';
import type { DeviceView, HubStatus, PairingStarted, TailscaleResult } from '../api/hub.ts';
import type { ConfirmService } from '../devices/confirm.ts';
import type { PairingService } from '../devices/pairing.ts';
import type { Device, DeviceStore } from '../devices/store.ts';
import { HubError, badInput, notFound } from '../errors.ts';
import { isPlatformId, type PeerFinder } from '../peers.ts';
import { knownPlatforms } from '../platforms.ts';
import type { SettingsStore } from '../settings.ts';
import { managePage } from './page.ts';
import { errorResponse, notFoundResponse, readBody } from './respond.ts';
import { appBuilt } from './web-app.ts';

const SETTINGS_BODY_MAX = 4096;

export interface LocalAppDeps {
  readonly version: string;
  readonly store: DeviceStore;
  readonly settings: SettingsStore;
  readonly pairing: PairingService;
  readonly confirm: ConfirmService;
  readonly peers: PeerFinder;
  readonly access: AccessRules;
  /** 밖 리스너 주소. 꺼져 있으면 null */
  readonly listenUrl: string | null;
  readonly listenWarning: string | null;
  readonly pushEnabled: boolean;
  /** 「Tailscale 로 연결」(시험은 가짜) */
  readonly connectTailscale: () => Promise<TailscaleResult>;
  readonly appDir?: string;
}

/**
 * 로컬 리스너(127.0.0.1)의 처리기: 관리 화면과 관리 API.
 * 모든 요청에 core `checkAccess`(Host, Origin)를 라우터보다 먼저 건다. 상태를 바꾸는 관리 API 는 Origin 이 있는 요청
 * (core `fromPage`)만 받는다. 다른 사이트의 브라우저와 Origin 을 붙이지 않는 도구(curl 기본)는 막지만, Origin 을 꾸며
 * 붙이는 이 PC 의 프로그램은 막지 못한다(제품 화면과 같은 수준, 설계 문서 「위협과 범위 밖」).
 */
export function localHandler(d: LocalAppDeps): (req: Request) => Response | Promise<Response> {
  const app = localApp(d);
  return (req) => checkAccess(req, d.access) ?? app.fetch(req);
}

export function localApp(d: LocalAppDeps): Hono {
  const app = new Hono();

  const pageOnly = (req: Request): void => {
    if (!fromPage(req)) {
      throw new HubError(403, '허브 화면에서만 할 수 있습니다.');
    }
  };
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
    passkey: d.confirm.registered(x),
  });

  app.get('/', (c) => c.html(managePage()));

  app.get('/api/hub', async (c) => {
    d.pairing.sweep();
    const s = d.settings.get();
    return c.json({
      version: d.version,
      publicUrl: s.publicUrl,
      listenUrl: d.listenUrl,
      listenWarning: d.listenWarning,
      confirmRequired: s.confirmRequired,
      pushEnabled: d.pushEnabled,
      appBuilt: appBuilt(d.appDir),
      platforms: await knownPlatforms(d.peers, d.settings),
      devices: d.store.list().map(view),
    } satisfies HubStatus);
  });

  app.patch('/api/settings', async (c) => {
    pageOnly(c.req.raw);
    let patch: unknown;
    try {
      patch = JSON.parse(new TextDecoder().decode(await readBody(c.req.raw, SETTINGS_BODY_MAX)));
    } catch (e) {
      throw e instanceof HubError ? e : badInput('본문은 JSON 이어야 합니다.');
    }
    if (typeof patch !== 'object' || patch === null) {
      throw badInput('본문은 JSON 객체여야 합니다.');
    }
    d.settings.update(patch);
    return c.json({ ok: true, result: '저장했습니다.' });
  });

  app.post('/api/tailscale', async (c) => {
    pageOnly(c.req.raw);
    const result = await d.connectTailscale();
    if (result.ok) {
      d.settings.update({ publicUrl: result.publicUrl });
    }
    return c.json(result satisfies TailscaleResult);
  });

  /** 지운 플랫폼을 폰 화면에서 뺀다. 다시 뜨면 다시 보인다 */
  app.delete('/api/platforms/:id', (c) => {
    pageOnly(c.req.raw);
    const id = c.req.param('id');
    if (!isPlatformId(id)) {
      throw notFound('없는 플랫폼입니다.');
    }
    d.settings.forget(id);
    return c.json({ ok: true, result: '폰 화면에서 뺐습니다.' });
  });

  app.post('/api/pairings', async (c) => {
    pageOnly(c.req.raw);
    const started = d.pairing.start();
    const { publicUrl } = d.settings.get();
    const url = publicUrl === null ? null : `${publicUrl}/#pair=${started.code}`;
    const svg = url === null ? null : await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return c.json({ code: started.code, url, svg, expiresAt: started.expiresAt } satisfies PairingStarted, 201);
  });

  app.post('/api/devices/:id/approve', (c) => {
    pageOnly(c.req.raw);
    return c.json(view(d.pairing.approve(c.req.param('id'))));
  });

  app.delete('/api/devices/:id/passkey', (c) => {
    pageOnly(c.req.raw);
    if (!d.confirm.reset(c.req.param('id'))) {
      throw notFound('기기가 없습니다.');
    }
    return c.json({ ok: true, result: '본인 확인을 초기화했습니다.' });
  });

  app.delete('/api/devices/:id', (c) => {
    pageOnly(c.req.raw);
    d.pairing.remove(c.req.param('id'));
    return c.json({ ok: true, result: '기기를 지웠습니다.' });
  });

  app.notFound(notFoundResponse);
  app.onError(errorResponse);
  return app;
}
