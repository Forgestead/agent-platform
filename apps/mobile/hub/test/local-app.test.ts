import { describe, expect, test } from 'bun:test';
import type { HubStatus, PairingStarted } from '../src/api/hub.ts';
import { TestDevice, pairRequest } from './support/device-client.ts';
import { LOCAL_PORT, pageRequest, testHub } from './support/hub.ts';

describe('관리 화면과 관리 API', () => {
  test('화면에서 QR 을 만들고, 폰이 쓴 뒤, 승인하고, 해제한다', async () => {
    const hub = testHub();
    const started = (await (await hub.local(pageRequest('POST', '/api/pairings'))).json()) as PairingStarted;
    expect(started.qr).toMatchObject({ v: 1, hub: 'http://100.64.0.1:8801' });
    expect(started.svg).toContain('<svg');

    const device = new TestDevice();
    const claimed = await hub.device(pairRequest({ code: started.qr.code, name: '내 폰', os: 'ios', publicKey: device.publicKey }));
    const { deviceId, verifyCode } = (await claimed.json()) as { deviceId: string; verifyCode: string };

    let status = (await (await hub.local(pageRequest('GET', '/api/hub'))).json()) as HubStatus;
    expect(status.devices).toEqual([expect.objectContaining({ id: deviceId, status: 'pending', verifyCode, name: '내 폰' })]);
    expect(JSON.stringify(status)).not.toContain(started.qr.code);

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

  test('밖 리스너가 꺼져 있으면 QR 그림을 만들지 않는다', async () => {
    const hub = testHub({ externalUrl: null });
    const started = (await (await hub.local(pageRequest('POST', '/api/pairings'))).json()) as PairingStarted;
    expect(started.svg).toBeNull();
    expect(started.qr.hub).toBeNull();
  });

  test('관리 화면을 준다', async () => {
    const hub = testHub();
    const res = await hub.local(pageRequest('GET', '/'));
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toContain('Forgestead 허브');
  });
});
