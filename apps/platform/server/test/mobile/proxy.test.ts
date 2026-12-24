import { loopbackGet } from '@forgestead/agent-core/platform/loopback-http.ts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { validApiPath } from '../../src/mobile/http/proxy.ts';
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
    const res = await hub.device(device.request('POST', '/device/p/dev/api/items?x=1', { body: '{"a":1}', headers: { cookie: 'leak=1' } }));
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

  test('사진 첨부는 1MB 를 넘어도 넘기고, 다른 요청은 413', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    const body = 'x'.repeat(4 * 1024 * 1024);
    const status = async (path: string) => (await hub.device(device.request('POST', `/device/p/dev${path}`, { body }))).status;
    expect([await status('/api/workspaces/attach'), await status('/api/research/attach')]).toEqual([200, 200]);
    expect(product.seen.map((s) => s.body.length)).toEqual([body.length, body.length]);
    expect([await status('/api/workspaces/1/ask'), await status('/api/research')]).toEqual([413, 413]);
  });

  test('떠 있지 않은 제품은 502, 표에 없는 제품은 404', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    expect((await hub.device(device.request('GET', '/device/p/video/api/x'))).status).toBe(502);
    expect((await hub.device(device.request('GET', '/device/p/nope/api/x'))).status).toBe(404);
  });

  test('플랫폼이 소개서로 막은 요청은 닿지 않고, 읽기와 연 것은 닿는다', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    const status = async (method: string, path: string) => (await hub.device(device.request(method, `/device/p/dev${path}`))).status;
    expect([await status('POST', '/api/system/shutdown'), await status('GET', '/static/app.js')]).toEqual([403, 400]);
    expect(product.seen).toHaveLength(0);
    expect([await status('GET', '/api/system/shutdown'), await status('POST', '/api/system/ping')]).toEqual([200, 200]);
  });

  test('소개서를 읽지 못하면 무엇을 막을지 모르므로 넘기지 않는다', async () => {
    product.manifest = null;
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    expect((await hub.device(device.request('POST', '/device/p/dev/api/items'))).status).toBe(502);
    expect(product.seen).toHaveLength(0);
  });

  test('플랫폼 목록은 떠 있는 제품을 알려 준다', async () => {
    const hub = testHub({ runDir: product.runDir });
    const device = await pairedDevice(hub);
    const body = (await (await hub.device(device.request('GET', '/device/platforms'))).json()) as {
      platforms: { id: string; running: boolean; version: string | null }[];
    };
    expect(body.platforms.find((p) => p.id === 'dev')).toMatchObject({ running: true, version: '9.9.9' });
  });

  test('제품을 찾는 사이에 기기를 지우면 중계를 열지 않는다', async () => {
    let probing!: () => void;
    const started = new Promise<void>((r) => (probing = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const hub = testHub({
      runDir: product.runDir,
      get: async (port, path, signal) => {
        probing();
        await gate;
        return loopbackGet(port, path, signal);
      },
    });
    const device = await pairedDevice(hub);
    const pending = hub.device(device.request('GET', '/device/p/dev/api/events'));
    // 서명 확인이 끝나고 제품 찾기(확인 호출)를 기다리는 동안 지운다
    await started;
    hub.pairing.remove(device.id);
    release();
    const res = await pending;
    expect(res.status).toBe(502);
    expect(product.seen).toHaveLength(0);
    expect(hub.proxy.openCount(device.id)).toBe(0);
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
