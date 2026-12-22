import { describe, expect, test } from 'bun:test';
import type { HubStatus, PairingStarted } from '../src/api/hub.ts';
import { HubError } from '../src/errors.ts';
import { publicUrlOf } from '../src/settings.ts';
import { FakeProduct } from './support/fake-product.ts';
import { TestDevice, pairRequest } from './support/device-client.ts';
import { LOCAL_PORT, PUBLIC_URL, pageRequest, pairedDevice, testHub } from './support/hub.ts';

describe('관리 화면과 관리 API', () => {
  test('화면에서 QR 을 만들고, 폰이 쓴 뒤, 승인하고, 해제한다', async () => {
    const hub = testHub();
    const started = (await (await hub.local(pageRequest('POST', '/api/pairings'))).json()) as PairingStarted;
    expect(started.url).toBe(`${PUBLIC_URL}/#pair=${started.code}`);
    expect(started.svg).toContain('<svg');

    const device = new TestDevice();
    const claimed = await hub.device(pairRequest({ code: started.code, name: '내 폰', os: 'ios', publicKey: device.publicKey }));
    const { deviceId, verifyCode } = (await claimed.json()) as { deviceId: string; verifyCode: string };

    let status = (await (await hub.local(pageRequest('GET', '/api/hub'))).json()) as HubStatus;
    expect(status.devices).toEqual([expect.objectContaining({ id: deviceId, status: 'pending', verifyCode, name: '내 폰' })]);
    expect(JSON.stringify(status)).not.toContain(started.code);

    expect((await hub.local(pageRequest('POST', `/api/devices/${deviceId}/approve`))).status).toBe(200);
    status = (await (await hub.local(pageRequest('GET', '/api/hub'))).json()) as HubStatus;
    expect(status.devices[0]?.status).toBe('active');

    expect((await hub.local(pageRequest('DELETE', `/api/devices/${deviceId}`))).status).toBe(200);
    expect(hub.store.list()).toHaveLength(0);
  });

  test('상태를 바꾸는 관리 API 는 화면(Origin)에서 온 요청만 받는다', async () => {
    const hub = testHub();
    const noOrigin = (method: string, path: string) =>
      new Request(`http://127.0.0.1:${LOCAL_PORT}${path}`, { method, headers: { host: `127.0.0.1:${LOCAL_PORT}` } });
    expect((await hub.local(noOrigin('POST', '/api/pairings'))).status).toBe(403);
    expect((await hub.local(noOrigin('POST', '/api/devices/x/approve'))).status).toBe(403);
    expect((await hub.local(noOrigin('DELETE', '/api/devices/x'))).status).toBe(403);
    expect((await hub.local(noOrigin('GET', '/api/hub'))).status).toBe(200);
  });

  test('다른 사이트의 Origin 과 이 PC 가 아닌 Host 는 core 접근 보호가 막는다', async () => {
    const hub = testHub();
    const evil = new Request(`http://127.0.0.1:${LOCAL_PORT}/api/pairings`, {
      method: 'POST',
      headers: { host: `127.0.0.1:${LOCAL_PORT}`, origin: 'https://evil.example' },
    });
    expect((await hub.local(evil)).status).toBe(403);
    const rebinding = new Request('http://evil.example/api/hub', { headers: { host: 'evil.example' } });
    expect((await hub.local(rebinding)).status).toBe(403);
  });

  test('웹앱 주소를 정하지 않았으면 QR 그림을 만들지 않는다', async () => {
    const hub = testHub({ publicUrl: null });
    const started = (await (await hub.local(pageRequest('POST', '/api/pairings'))).json()) as PairingStarted;
    expect(started.svg).toBeNull();
    expect(started.url).toBeNull();
  });

  test('주소와 본인 확인을 화면에서 바꾸고, 잘못된 주소는 받지 않는다', async () => {
    const hub = testHub({ publicUrl: null });
    expect((await hub.local(pageRequest('PATCH', '/api/settings', { publicUrl: `${PUBLIC_URL}/`, confirmRequired: true }))).status).toBe(200);
    expect(hub.settings.get()).toMatchObject({ publicUrl: PUBLIC_URL, confirmRequired: true });
    for (const bad of [{ publicUrl: 'http://192.168.0.2:8801' }, { publicUrl: 'x' }, { confirmRequired: 'no' }]) {
      expect((await hub.local(pageRequest('PATCH', '/api/settings', bad))).status).toBe(400);
    }
    expect(hub.settings.get().publicUrl).toBe(PUBLIC_URL);
    expect(publicUrlOf('http://localhost:8801')).toBe('http://localhost:8801');
    expect(() => publicUrlOf(`${PUBLIC_URL}/app`)).toThrow(HubError);
  });

  test('Tailscale 로 연결하면 받은 주소를 웹앱 주소로 둔다', async () => {
    const url = 'https://other.tail1.ts.net:8443';
    const hub = testHub({ publicUrl: null, connectTailscale: () => Promise.resolve({ ok: true, publicUrl: url, result: '됨' }) });
    expect((await hub.local(pageRequest('POST', '/api/tailscale'))).status).toBe(200);
    expect(hub.settings.get().publicUrl).toBe(url);
  });

  test('한 번 뜬 플랫폼만 기억하고, 꺼져도 남으며, 빼면 사라진다', async () => {
    const product = new FakeProduct('research');
    const hub = testHub({ runDir: product.runDir });
    const ids = async (): Promise<unknown> =>
      ((await (await hub.local(pageRequest('GET', '/api/hub'))).json()) as HubStatus).platforms.map((p) => [p.id, p.running]);
    try {
      expect(await ids()).toEqual([['research', true]]);
    } finally {
      await product.stop();
    }
    expect(await ids()).toEqual([['research', false]]);
    const device = await pairedDevice(hub);
    const seen = (await (await hub.device(device.request('GET', '/device/platforms'))).json()) as { platforms: { id: string }[] };
    expect(seen.platforms.map((p) => p.id)).toEqual(['research']);
    expect((await hub.local(pageRequest('DELETE', '/api/platforms/research'))).status).toBe(200);
    expect(await ids()).toEqual([]);
    expect((await hub.local(pageRequest('DELETE', '/api/platforms/nope'))).status).toBe(404);
  });

  test('관리 화면을 준다', async () => {
    const hub = testHub();
    const res = await hub.local(pageRequest('GET', '/'));
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toContain('Forgestead 허브');
  });
});
