import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Hono } from 'hono';

import type { PlatformsResponse } from '../src/api/peers.ts';
import { accessConfig, checkAccess } from '../src/http/access-control.ts';
import { type Listener, listen } from '../src/http/listen.ts';
import { peerRoutes } from '../src/http/peer-routes.ts';
import { type PeerOptions, type PlatformSelf, announcePlatform } from '../src/platform/peers.ts';

// 실제 `~/.forgestead` 는 건드리지 않는다
const root = mkdtempSync(join(tmpdir(), 'agent-core-peer-routes-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function appOf(self: PlatformSelf, opts: PeerOptions): Hono {
  const app = new Hono();
  peerRoutes(app, { self, opts });
  return app;
}

/** 제품처럼 띄운다: 포트를 잡고, 접근 보호를 라우터 앞에 두고, 알린다. */
function start(id: PlatformSelf['id'], version: string, opts: PeerOptions): { readonly listener: Listener; readonly self: PlatformSelf; stop(): Promise<void> } {
  const listener = listen(0);
  const self: PlatformSelf = { id, version, port: listener.port };
  const app = appOf(self, opts);
  const rules = { ...accessConfig(undefined, undefined), port: listener.port };
  listener.serve((req) => checkAccess(req, rules) ?? app.fetch(req));
  const announced = announcePlatform(self, opts);
  return {
    listener,
    self,
    stop: async () => {
      announced.close();
      await listener.server.stop(true);
    },
  };
}

describe('플랫폼 라우트', () => {
  test('GET /api/platforms/self 는 id, 이름, 버전만 준다', async () => {
    const app = appOf({ id: 'video', version: '0.2.0', port: 18790 }, { runDir: join(root, 'none'), enabled: true });
    const res = await app.request('/api/platforms/self');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(await res.json()).toEqual({ id: 'video', name: 'Video Agent', version: '0.2.0' });
  });

  test('GET /api/platforms 는 { platforms } 로 표의 셋을 준다', async () => {
    const app = appOf({ id: 'video', version: '0.2.0', port: 18790 }, { runDir: join(root, 'none'), enabled: true });
    const res = await app.request('/api/platforms');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      platforms: [
        { id: 'dev', name: 'Dev Agent', label: '개발', current: false, running: false, url: null, version: null },
        { id: 'research', name: 'Research Agent', label: '연구', current: false, running: false, url: null, version: null },
        { id: 'video', name: 'Video Agent', label: '영상', current: true, running: true, url: 'http://127.0.0.1:18790/', version: '0.2.0' },
      ],
    });
  });

  test('GET 만 받는다. 표에 없는 id 로는 달지 못한다', async () => {
    const app = appOf({ id: 'dev', version: '3.8.0', port: 18777 }, { runDir: join(root, 'none'), enabled: true });
    expect((await app.request('/api/platforms', { method: 'POST' })).status).toBe(404);
    expect((await app.request('/api/platforms/self', { method: 'DELETE' })).status).toBe(404);
    expect(() => appOf({ id: 'music' as 'dev', version: '1', port: 18777 }, { runDir: join(root, 'none'), enabled: true })).toThrow('알 수 없는 플랫폼');
  });

  test('두 제품을 띄우면 서로 보인다(접근 보호를 지나서). 하나가 끝나면 고를 수 없게 된다', async () => {
    const opts: PeerOptions = { runDir: join(root, 'pair'), enabled: true, timeoutMs: 2000 };
    const dev = start('dev', '3.8.0', opts);
    const research = start('research', '0.3.0', opts);
    const platforms = async (port: number): Promise<PlatformsResponse['platforms']> =>
      ((await (await fetch(`http://127.0.0.1:${port}/api/platforms`)).json()) as PlatformsResponse).platforms;
    try {
      expect(await platforms(dev.listener.port)).toEqual([
        { id: 'dev', name: 'Dev Agent', label: '개발', current: true, running: true, url: `http://127.0.0.1:${dev.listener.port}/`, version: '3.8.0' },
        { id: 'research', name: 'Research Agent', label: '연구', current: false, running: true, url: `http://127.0.0.1:${research.listener.port}/`, version: '0.3.0' },
        { id: 'video', name: 'Video Agent', label: '영상', current: false, running: false, url: null, version: null },
      ]);
      expect((await platforms(research.listener.port)).map((p) => [p.id, p.current, p.running])).toEqual([
        ['dev', false, true],
        ['research', true, true],
        ['video', false, false],
      ]);

      await research.stop();
      expect((await platforms(dev.listener.port))[1]).toEqual({ id: 'research', name: 'Research Agent', label: '연구', current: false, running: false, url: null, version: null });
    } finally {
      await research.stop();
      await dev.stop();
    }
  });

  test('죽은 제품이 남긴 파일의 포트에 다른 제품이 뜨면 떠 있지 않은 것으로 보인다', async () => {
    const opts: PeerOptions = { runDir: join(root, 'stale'), enabled: true, timeoutMs: 2000 };
    const dev = start('dev', '3.8.0', opts);
    const video = start('video', '0.2.0', opts);
    try {
      // 연구가 알림을 지우지 못하고 죽었고, 그 포트에 영상이 떴다
      writeFileSync(
        join(opts.runDir, 'research.json'),
        JSON.stringify({ id: 'research', name: 'Research Agent', version: '0.3.0', url: `http://127.0.0.1:${video.listener.port}/`, pid: 4242, startedAt: 'x' }),
        'utf8',
      );
      const res = await fetch(`http://127.0.0.1:${dev.listener.port}/api/platforms`);
      const { platforms } = (await res.json()) as PlatformsResponse;
      expect(platforms.map((p) => [p.id, p.running])).toEqual([
        ['dev', true],
        ['research', false],
        ['video', true],
      ]);
    } finally {
      await video.stop();
      await dev.stop();
    }
  });

  test('꺼 둔 제품은 알리지 않아 다른 제품에 보이지 않는다(자기 소개는 답한다)', async () => {
    const runDir = join(root, 'off');
    const dev = start('dev', '3.8.0', { runDir, enabled: true, timeoutMs: 2000 });
    const demo = start('research', '0.3.0', { runDir, enabled: false });
    try {
      const { platforms } = (await (await fetch(`http://127.0.0.1:${dev.listener.port}/api/platforms`)).json()) as PlatformsResponse;
      expect(platforms.map((p) => [p.id, p.running])).toEqual([
        ['dev', true],
        ['research', false],
        ['video', false],
      ]);
      expect(await (await fetch(`http://127.0.0.1:${demo.listener.port}/api/platforms/self`)).json()).toEqual({ id: 'research', name: 'Research Agent', version: '0.3.0' });
      const seen = (await (await fetch(`http://127.0.0.1:${demo.listener.port}/api/platforms`)).json()) as PlatformsResponse;
      expect(seen.platforms.map((p) => [p.id, p.running])).toEqual([
        ['dev', false],
        ['research', true],
        ['video', false],
      ]);
    } finally {
      await demo.stop();
      await dev.stop();
    }
  });
});
