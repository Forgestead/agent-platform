import { describe, expect, test } from 'bun:test';

import pkg from '../../package.json' with { type: 'json' };
import type { MobileStatus, PairingStarted } from '../../src/api/mobile.ts';
import { HubError } from '../../src/mobile/errors.ts';
import { publicUrlOf } from '../../src/mobile/settings.ts';
import { pairRequest, TestDevice } from './support/device-client.ts';
import { FakeProduct } from './support/fake-product.ts';
import { manage, pairedDevice, PUBLIC_URL, testHub } from './support/hub.ts';

describe('관리 화면과 관리 API', () => {
  test('화면에서 QR 을 만들고, 폰이 쓴 뒤, 승인하고, 해제한다', async () => {
    const hub = testHub();
    const started = (await (await manage(hub, 'POST', '/pairings')).json()) as PairingStarted;
    expect(started.url).toBe(`${PUBLIC_URL}/#pair=${started.code}`);
    expect(started.svg).toContain('<svg');

    const device = new TestDevice();
    const claimed = await hub.device(pairRequest({ code: started.code, name: '내 폰', os: 'ios', publicKey: device.publicKey }));
    const { deviceId, verifyCode } = (await claimed.json()) as { deviceId: string; verifyCode: string };

    let status = (await (await manage(hub, 'GET', '/')).json()) as MobileStatus;
    expect(status.devices).toEqual([expect.objectContaining({ id: deviceId, status: 'pending', verifyCode, name: '내 폰' })]);
    expect(JSON.stringify(status)).not.toContain(started.code);

    expect((await manage(hub, 'POST', `/devices/${deviceId}/approve`)).status).toBe(200);
    status = (await (await manage(hub, 'GET', '/')).json()) as MobileStatus;
    expect(status.devices[0]?.status).toBe('active');

    expect((await manage(hub, 'DELETE', `/devices/${deviceId}`)).status).toBe(200);
    expect(hub.store.list()).toHaveLength(0);
  });

  test('웹앱 주소를 정하지 않았으면 QR 그림을 만들지 않는다', async () => {
    const hub = testHub({ publicUrl: null });
    const started = (await (await manage(hub, 'POST', '/pairings')).json()) as PairingStarted;
    expect(started.svg).toBeNull();
    expect(started.url).toBeNull();
  });

  test('주소와 본인 확인을 화면에서 바꾸고, 잘못된 주소는 받지 않는다', async () => {
    const hub = testHub({ publicUrl: null });
    expect((await manage(hub, 'PATCH', '/settings', { publicUrl: `${PUBLIC_URL}/`, confirmRequired: true })).status).toBe(200);
    expect(hub.settings.get()).toMatchObject({ publicUrl: PUBLIC_URL, confirmRequired: true });
    for (const bad of [{ publicUrl: 'http://192.168.0.2:8801' }, { publicUrl: 'x' }, { confirmRequired: 'no' }]) {
      expect((await manage(hub, 'PATCH', '/settings', bad)).status).toBe(400);
    }
    expect(hub.settings.get().publicUrl).toBe(PUBLIC_URL);
    expect(publicUrlOf('http://localhost:8801')).toBe('http://localhost:8801');
    expect(() => publicUrlOf(`${PUBLIC_URL}/app`)).toThrow(HubError);
  });

  test('Tailscale 로 연결하면 받은 주소를 웹앱 주소로 둔다', async () => {
    const url = 'https://other.tail1.ts.net:8443';
    const hub = testHub({ publicUrl: null, connectTailscale: () => Promise.resolve({ ok: true, publicUrl: url, result: '됨' }) });
    expect((await manage(hub, 'POST', '/tailscale')).status).toBe(200);
    expect(hub.settings.get().publicUrl).toBe(url);
  });

  test('폰용 Tailscale 앱을 받는 QR 을 그림으로 준다', async () => {
    const res = await manage(testHub(), 'GET', '/tailscale/app.svg');
    expect(res.headers.get('content-type')).toContain('image/svg+xml');
    expect(await res.text()).toContain('<svg');
  });

  test('설치된 플랫폼만 폰에 보이고, 꺼져도 남는다', async () => {
    const product = new FakeProduct('research');
    const hub = testHub({ runDir: product.runDir, installed: ['research', 'video'] });
    const onPhone = [
      { id: 'research', name: 'Research Agent', label: '연구', running: true, version: '9.9.9' },
      { id: 'video', name: 'Video Agent', label: '영상', running: false, version: null },
    ];
    try {
      const device = await pairedDevice(hub);
      expect(await (await hub.device(device.request('GET', '/device/platforms'))).json()).toEqual({ platforms: onPhone });
      expect(await (await manage(hub, 'GET', '/')).json()).toMatchObject({ platforms: onPhone, problem: null });
    } finally {
      await product.stop();
    }
  });

  test('폰의 요약은 켜진 플랫폼의 상태에서 모은다. 답하지 않는 플랫폼은 뺀다', async () => {
    const product = new FakeProduct('research');
    const hub = testHub({ runDir: product.runDir, installed: ['research', 'video'] });
    const at = new Date().toISOString();
    const turn = { id: 't1', title: '실험 승인', href: '/', at, ask: '실험 승인', place: null };
    const usage = { at, windows: [{ id: '5h', percent: 34, resetsAt: null }] };
    try {
      const device = await pairedDevice(hub);
      const read = async () => (await hub.device(device.request('GET', '/device/overview'))).json();
      expect(await read()).toEqual({ version: pkg.version, turns: {}, home: {}, usage: null });
      product.answers.set('/api/shell/status', {
        contract: 1,
        health: { state: 'ok', message: null },
        turns: [turn],
        jobs: [],
        notices: [
          { id: 'n1', title: '표 정리 완료', href: '/', at, level: 'ok', push: null },
          { id: 'n2', title: '새 버전', href: '/', at, level: 'info', push: null },
        ],
        usage,
      });
      expect(await read()).toEqual({
        version: pkg.version,
        turns: { research: 1 },
        // 안내는 최근 완료에 넣지 않고, 프로젝트를 주지 않는 옛 플랫폼은 빈 목록이다
        home: {
          research: { turns: [turn], projects: [], jobs: [], done: [{ id: 'n1', title: '표 정리 완료', href: '/', at, failed: false }] },
        },
        usage,
      });
      expect((await hub.device(new Request('http://hub.test/device/overview'))).status).toBe(401);
    } finally {
      await product.stop();
    }
  });
});
