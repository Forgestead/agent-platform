import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { DEVICES_FILE, DeviceStore } from '../../src/mobile/devices/store.ts';
import { AUTH_FAILED } from '../../src/mobile/errors.ts';
import { pairRequest, TestDevice } from './support/device-client.ts';
import { pairedDevice, PUBLIC_URL, testHub } from './support/hub.ts';

describe('기기 인증', () => {
  test('등록하지 않은 기기의 요청은 모두 401 이다', async () => {
    const hub = testHub();
    const stranger = new TestDevice();
    stranger.id = 'nope';
    for (const path of ['/device/pair/status', '/device/platforms', '/device/p/dev/api/items']) {
      const res = await hub.device(stranger.request('GET', path));
      expect(res.status).toBe(401);
      expect(((await res.json()) as { result: string }).result).toBe(AUTH_FAILED);
    }
    const unsigned = await hub.device(new Request('http://hub.test/device/platforms'));
    expect(unsigned.status).toBe(401);
  });

  test('다른 기기의 id 를 대도 그 기기의 열쇠가 아니면 거부한다', async () => {
    const hub = testHub();
    const real = await pairedDevice(hub);
    const fake = new TestDevice();
    fake.id = real.id;
    expect((await hub.device(fake.request('GET', '/device/platforms'))).status).toBe(401);
    expect((await hub.device(real.request('GET', '/device/platforms'))).status).toBe(200);
  });

  test('대기 기기는 상태만 묻는다', async () => {
    const hub = testHub();
    const device = await pairedDevice(hub, false);
    const status = await hub.device(device.request('GET', '/device/pair/status'));
    expect(await status.json()).toMatchObject({ status: 'pending', name: '내 폰', push: false, passkey: false });
    expect((await hub.device(device.request('GET', '/device/platforms'))).status).toBe(401);
    hub.pairing.approve(device.id);
    expect(await (await hub.device(device.request('GET', '/device/pair/status'))).json()).toMatchObject({ status: 'active', push: false });
  });

  test('같은 nonce 는 다시 받지 않는다', async () => {
    const hub = testHub();
    const device = await pairedDevice(hub);
    const nonce = 'A'.repeat(22);
    expect((await hub.device(device.request('GET', '/device/platforms', { nonce }))).status).toBe(200);
    expect((await hub.device(device.request('GET', '/device/platforms', { nonce }))).status).toBe(401);
  });

  test('허용 폭 끝에서 받은 요청을 두 배 폭 끝에서 다시 보내도 거부한다', async () => {
    let now = 1_000_000_000_000;
    const hub = testHub({ now: () => now });
    const device = await pairedDevice(hub);
    const nonce = 'B'.repeat(22);
    const sent = now + 60_000;
    expect((await hub.device(device.request('GET', '/device/platforms', { nonce, time: sent }))).status).toBe(200);
    now += 120_000;
    expect((await hub.device(device.request('GET', '/device/platforms', { nonce, time: sent }))).status).toBe(401);
  });

  test('시각이 60초 넘게 어긋나면 거부한다', async () => {
    const hub = testHub();
    const device = await pairedDevice(hub);
    expect((await hub.device(device.request('GET', '/device/platforms', { time: Date.now() - 61_000 }))).status).toBe(401);
    expect((await hub.device(device.request('GET', '/device/platforms', { time: Date.now() + 61_000 }))).status).toBe(401);
  });

  test('서명한 경로나 본문과 다르면 거부한다', async () => {
    const hub = testHub();
    const device = await pairedDevice(hub);
    const other = await hub.device(device.request('GET', '/device/platforms', { signPath: '/device/pair/status' }));
    expect(other.status).toBe(401);
    const query = await hub.device(device.request('GET', '/device/platforms?x=1', { signPath: '/device/platforms' }));
    expect(query.status).toBe(401);
  });

  test('해제한 기기는 바로 거부한다', async () => {
    const hub = testHub();
    const device = await pairedDevice(hub);
    hub.pairing.remove(device.id);
    expect((await hub.device(device.request('GET', '/device/platforms'))).status).toBe(401);
  });

  test('Origin 은 웹앱 주소와 같을 때만 받는다', async () => {
    const hub = testHub();
    const from = async (origin: string): Promise<number> => (await hub.device(pairRequest({ code: 'x' }, { origin }))).status;
    expect(await from('https://evil.example')).toBe(403);
    expect(await from('null')).toBe(403);
    expect(await from(PUBLIC_URL)).toBe(400);
    const device = await pairedDevice(hub);
    expect((await hub.device(device.request('GET', '/device/platforms', { headers: { origin: PUBLIC_URL } }))).status).toBe(200);
    hub.settings.update({ publicUrl: null });
    expect(await from(PUBLIC_URL)).toBe(403);
  });

  test('밖 리스너에는 관리 API 가 없다', async () => {
    const hub = testHub();
    for (const [method, path] of [
      ['GET', '/api/hub'],
      ['POST', '/api/pairings'],
      ['POST', '/api/devices/x/approve'],
    ] as const) {
      expect((await hub.device(new Request(`http://hub.test${path}`, { method }))).status).toBe(404);
    }
  });

  test('페어링 본문이 JSON 이 아니면 400', async () => {
    const hub = testHub();
    const res = await hub.device(new Request('http://hub.test/device/pair', { method: 'POST', body: 'nope' }));
    expect(res.status).toBe(400);
  });
});

describe('기기 목록 파일', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  test('공개 키만 저장하고 0600 으로 쓰며 다시 읽는다', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'hub-store-')), 'hub');
    dirs.push(join(dir, '..'));
    const store = new DeviceStore(dir);
    const device = new TestDevice();
    store.put({
      id: 'd1',
      name: '폰',
      os: 'ios',
      publicKey: device.publicKey,
      status: 'active',
      verifyCode: '123456',
      createdAt: 1,
      approvedAt: 2,
      lastSeenAt: null,
      push: null,
      pushMuted: [],
      passkey: null,
      lastPush: null,
    });
    await store.flush();
    const file = join(dir, DEVICES_FILE);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain(device.publicKey);
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(dir).mode & 0o777).toBe(0o700);
    }
    expect(new DeviceStore(dir).get('d1')?.name).toBe('폰');
  });
});
