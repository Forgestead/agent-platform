import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { blockedForDevice, validApiPath } from '../src/http/proxy.ts';
import { FakeProduct } from './support/fake-product.ts';
import { pairedDevice, testHub } from './support/hub.ts';

describe('중계 경로 검사', () => {
  test('/api/… 만, 특수 글자 없이', () => {
    expect(validApiPath('/api/items')).toBe(true);
    expect(validApiPath('/api/items/12/')).toBe(true);
    for (const bad of ['/', '/static/x', '/api/../x', '/api/./x', '/api//x', '/api/%2e%2e', '/api;x', '/api/a\\b', '/apix']) {
      expect(validApiPath(bad)).toBe(false);
    }
  });

  test('플랫폼 관리와 재시작, 종료는 GET 외에 막는다', () => {
    expect(blockedForDevice('POST', '/api/maintain')).toBe(true);
    expect(blockedForDevice('POST', '/api/maintain/push')).toBe(true);
    expect(blockedForDevice('POST', '/api/MAINTAIN/1/abort')).toBe(true);
    expect(blockedForDevice('POST', '/api/system/restart')).toBe(true);
    expect(blockedForDevice('POST', '/api/system/shutdown/')).toBe(true);
    expect(blockedForDevice('GET', '/api/maintain')).toBe(false);
    expect(blockedForDevice('POST', '/api/maintainers')).toBe(false);
    expect(blockedForDevice('POST', '/api/issues-merge')).toBe(false);
  });
});

describe('제품으로 중계', () => {
  let product: FakeProduct;
  beforeEach(() => {
    product = new FakeProduct('dev');
  });
  afterEach(async () => {
    await product.stop();
  });

  test('승인한 기기의 요청을 127.0.0.1 의 제품으로 넘기고 Origin 을 그 제품 화면으로 둔다', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    const res = await hub.device(
      device.request('POST', '/device/p/dev/api/items?x=1', { body: '{"a":1}', headers: { cookie: 'leak=1' } }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, method: 'POST' });
    expect(res.headers.get('set-cookie')).toBeNull();
    const seen = product.seen.at(-1)!;
    expect(seen).toMatchObject({
      method: 'POST',
      path: '/api/items?x=1',
      host: `127.0.0.1:${product.port}`,
      origin: `http://127.0.0.1:${product.port}`,
      cookie: null,
      body: '{"a":1}',
    });
  });

  test('큰 응답도 끝까지 받는다', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    const res = await hub.device(device.request('GET', '/device/p/dev/api/big'));
    expect((await res.text()).length).toBe(200_000);
  });

  test('떠 있지 않은 제품은 502, 표에 없는 제품은 404', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    expect((await hub.device(device.request('GET', '/device/p/video/api/x'))).status).toBe(502);
    expect((await hub.device(device.request('GET', '/device/p/nope/api/x'))).status).toBe(404);
  });

  test('막힌 경로는 제품에 닿지 않는다', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    expect((await hub.device(device.request('POST', '/device/p/dev/api/system/shutdown'))).status).toBe(403);
    expect((await hub.device(device.request('GET', '/device/p/dev/static/app.js'))).status).toBe(400);
    expect(product.seen).toHaveLength(0);
  });

  test('플랫폼 목록은 떠 있는 제품을 알려 준다', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    const body = (await (await hub.device(device.request('GET', '/device/platforms'))).json()) as {
      platforms: { id: string; running: boolean; version: string | null }[];
    };
    expect(body.platforms.find((p) => p.id === 'dev')).toMatchObject({ running: true, version: '9.9.9' });
    expect(body.platforms.find((p) => p.id === 'video')).toMatchObject({ running: false });
  });

  test('SSE 를 흘려보내고, 기기를 해제하면 열린 중계를 끊는다', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    const res = await hub.device(device.request('GET', '/device/p/dev/api/events', { headers: { accept: 'text/event-stream' } }));
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain('event: hello');
    expect(hub.proxy.openCount(device.id)).toBe(1);
    hub.pairing.remove(device.id);
    expect(hub.proxy.openCount(device.id)).toBe(0);
    await expect(reader.read()).rejects.toThrow();
  });
});
