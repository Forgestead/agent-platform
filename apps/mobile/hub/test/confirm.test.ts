import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { GRANT_MS } from '../src/devices/confirm.ts';
import { FakeProduct } from './support/fake-product.ts';
import { PUBLIC_URL, pageRequest, pairedDevice, testHub } from './support/hub.ts';
import { TestPasskey } from './support/passkey.ts';
import type { TestDevice } from './support/device-client.ts';

type Hub = ReturnType<typeof testHub>;

describe('본인 확인(패스키)', () => {
  let product: FakeProduct;
  let now = 0;
  beforeEach(() => {
    product = new FakeProduct('dev');
    now = Date.now();
  });
  afterEach(() => product.stop());

  const hubOf = (): Hub => testHub({ runDir: product.runDir, confirmRequired: true, now: () => now });
  const send = (hub: Hub, device: TestDevice, method: string, path: string, body?: unknown): Response | Promise<Response> =>
    hub.device(device.request(method, path, { time: now, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  const act = (hub: Hub, device: TestDevice): Response | Promise<Response> => send(hub, device, 'POST', '/device/p/dev/api/items', { a: 1 });

  async function run(hub: Hub, device: TestDevice, key: TestPasskey, kind: 'register' | 'verify', origin = PUBLIC_URL): Promise<number> {
    const options = (await (await send(hub, device, 'POST', `/device/confirm/${kind}/options`)).json()) as { challenge: string };
    const answer = kind === 'register' ? key.register(options.challenge, origin) : key.verify(options.challenge, origin);
    return (await send(hub, device, 'POST', `/device/confirm/${kind}`, answer)).status;
  }

  test('확인 전에는 읽기만 되고, 등록하면 10분 동안 보내고, 지나면 다시 확인한다', async () => {
    const hub = hubOf();
    const device = await pairedDevice(hub);
    const key = new TestPasskey();
    expect((await send(hub, device, 'GET', '/device/p/dev/api/items')).status).toBe(200);
    const refused = await act(hub, device);
    expect(refused.status).toBe(428);
    expect(await refused.json()).toMatchObject({ ok: false, confirm: 'register' });
    expect(product.seen.some((s) => s.method === 'POST')).toBe(false);

    expect(await run(hub, device, key, 'register')).toBe(200);
    expect((await act(hub, device)).status).toBe(200);
    now += GRANT_MS;
    expect(await (await act(hub, device)).json()).toMatchObject({ confirm: 'verify' });
    expect(await run(hub, device, key, 'verify')).toBe(200);
    expect((await act(hub, device)).status).toBe(200);
  });

  test('다른 출처, 다른 열쇠, 다시 쓴 답은 받지 않는다', async () => {
    const hub = hubOf();
    const device = await pairedDevice(hub);
    const key = new TestPasskey();
    expect(await run(hub, device, key, 'register', 'https://evil.example')).toBe(400);
    expect(await run(hub, device, key, 'register')).toBe(200);
    now += GRANT_MS;
    expect(await run(hub, device, new TestPasskey(key.id, 100), 'verify')).toBe(400);
    const { challenge } = (await (await send(hub, device, 'POST', '/device/confirm/verify/options')).json()) as { challenge: string };
    const answer = key.verify(challenge, PUBLIC_URL);
    expect((await send(hub, device, 'POST', '/device/confirm/verify', answer)).status).toBe(200);
    expect((await send(hub, device, 'POST', '/device/confirm/verify', answer)).status).toBe(400);
  });

  test('등록한 뒤에는 폰에서 바꾸지 못하고, PC 에서 초기화하면 다시 등록한다', async () => {
    const hub = hubOf();
    const device = await pairedDevice(hub);
    await run(hub, device, new TestPasskey(), 'register');
    expect((await send(hub, device, 'POST', '/device/confirm/register/options')).status).toBe(409);
    expect((await hub.local(pageRequest('DELETE', `/api/devices/${device.id}/passkey`))).status).toBe(200);
    expect(await (await act(hub, device)).json()).toMatchObject({ confirm: 'register' });
    expect(await run(hub, device, new TestPasskey(), 'register')).toBe(200);
  });

  test('한 기기의 확인은 다른 기기에 통하지 않고, 관리 화면에서 끄면 바로 보낸다', async () => {
    const hub = hubOf();
    const a = await pairedDevice(hub);
    const b = await pairedDevice(hub);
    await run(hub, a, new TestPasskey(), 'register');
    expect((await act(hub, b)).status).toBe(428);
    hub.settings.update({ confirmRequired: false });
    expect((await act(hub, b)).status).toBe(200);
  });
});
