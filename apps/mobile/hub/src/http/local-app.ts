import { Hono } from 'hono';
import QRCode from 'qrcode';
import { checkAccess, fromPage, type AccessRules } from '@forgestead/agent-core/http/access-control.ts';
import type { DeviceView, HubStatus, PairingQr, PairingStarted } from '../api/hub.ts';
import type { PairingService } from '../devices/pairing.ts';
import type { Device, DeviceStore } from '../devices/store.ts';
import { HubError } from '../errors.ts';
import { managePage } from './page.ts';
import { errorResponse, notFoundResponse } from './respond.ts';

export interface LocalAppDeps {
  readonly version: string;
  readonly store: DeviceStore;
  readonly pairing: PairingService;
  readonly access: AccessRules;
  /** 밖 리스너 주소. 꺼져 있으면 null */
  readonly externalUrl: string | null;
  readonly externalWarning: string | null;
  readonly pushEnabled: boolean;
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

  app.get('/', (c) => c.html(managePage()));

  app.get('/api/hub', (c) => {
    d.pairing.sweep();
    return c.json({
      version: d.version,
      externalUrl: d.externalUrl,
      externalWarning: d.externalWarning,
      pushEnabled: d.pushEnabled,
      devices: d.store.list().map(view),
    } satisfies HubStatus);
  });

  app.post('/api/pairings', async (c) => {
    pageOnly(c.req.raw);
    const started = d.pairing.start();
    const qr: PairingQr = { v: 1, hub: d.externalUrl, code: started.code };
    const svg = d.externalUrl === null ? null : await QRCode.toString(JSON.stringify(qr), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return c.json({ qr, svg, expiresAt: started.expiresAt } satisfies PairingStarted, 201);
  });

  app.post('/api/devices/:id/approve', (c) => {
    pageOnly(c.req.raw);
    return c.json(view(d.pairing.approve(c.req.param('id'))));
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

function view(d: Device): DeviceView {
  return {
    id: d.id,
    name: d.name,
    os: d.os,
    status: d.status,
    verifyCode: d.verifyCode,
    createdAt: d.createdAt,
    approvedAt: d.approvedAt,
    lastSeenAt: d.lastSeenAt,
    push: d.pushToken !== null,
  };
}
