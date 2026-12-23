import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { PLATFORM_SELF_PATH, type PlatformsResponse, type PlatformStatus } from '../src/api/peers.ts';
import { accessConfig, checkAccess } from '../src/http/access-control.ts';
import { type Handler, listen, type Listener } from '../src/http/listen.ts';
import { peerRoutes, type PeerRoutesDeps } from '../src/http/peer-routes.ts';
import { newNonce, proofOf } from '../src/platform/peer-proof.ts';
import { announcePlatform, type PeerGet, type PeerOptions, type PlatformSelf, readAnnouncement } from '../src/platform/peers.ts';
import { nonceOf } from './support/fake-peer.ts';

// 실제 `~/.forgestead` 는 건드리지 않는다
const root = mkdtempSync(join(tmpdir(), 'agent-core-peer-routes-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const NONE: PeerOptions = { runDir: join(root, 'none'), enabled: true };

function appOf(self: PlatformSelf, opts: PeerOptions, extra: Partial<PeerRoutesDeps> = {}): Hono {
  const app = new Hono();
  peerRoutes(app, { self, opts, ...extra });
  return app;
}

interface Running {
  readonly listener: Listener;
  readonly self: PlatformSelf;
  readonly written: boolean;
  /** 서버에 단 처리기(접근 보호 + 라우터) */
  readonly handle: Handler;
  stop(): Promise<void>;
}

/** 제품처럼 띄운다: 포트를 잡고, 접근 보호를 라우터 앞에 두고, 알린다. 목록은 두지 않는다(끝난 것이 바로 보이게). */
async function start(id: PlatformSelf['id'], version: string, opts: PeerOptions): Promise<Running> {
  const listener = listen(0);
  const self: PlatformSelf = { id, version, port: listener.port };
  const app = appOf(self, opts, { cacheMs: 0 });
  const rules = { ...accessConfig(undefined, undefined), port: listener.port };
  const handle: Handler = (req) => checkAccess(req, rules) ?? app.fetch(req);
  listener.serve(handle);
  const announced = announcePlatform(self, opts);
  return {
    listener,
    self,
    handle,
    written: await announced.written,
    stop: async () => {
      announced.close();
      await listener.server.stop(true);
    },
  };
}

async function platformsOf(port: number): Promise<readonly PlatformStatus[]> {
  return ((await (await fetch(`http://127.0.0.1:${port}/api/platforms`)).json()) as PlatformsResponse).platforms;
}

const down = { current: false, running: false, url: null, port: null, version: null };

describe('플랫폼 라우트', () => {
  test('GET /api/platforms/self 는 id, 이름, 버전만 준다', async () => {
    const app = appOf({ id: 'video', version: '0.2.0', port: 18790 }, NONE);
    const res = await app.request('/api/platforms/self');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(await res.json()).toEqual({ id: 'video', name: 'Video Agent', version: '0.2.0' });
  });

  test('GET /api/platforms 는 { platforms, discovery } 로 표의 셋과 찾기가 켜졌는지를 준다', async () => {
    const app = appOf({ id: 'video', version: '0.2.0', port: 18790 }, NONE);
    const res = await app.request('/api/platforms');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      platforms: [
        { id: 'dev', name: 'Dev Agent', label: '개발', ...down },
        { id: 'research', name: 'Research Agent', label: '연구', ...down },
        {
          id: 'video',
          name: 'Video Agent',
          label: '영상',
          current: true,
          running: true,
          url: 'http://127.0.0.1:18790/',
          port: 18790,
          version: '0.2.0',
        },
      ],
      discovery: true,
    });
  });

  test('GET 만 받는다', async () => {
    const app = appOf({ id: 'dev', version: '3.8.0', port: 18777 }, NONE);
    expect((await app.request('/api/platforms', { method: 'POST' })).status).toBe(404);
    expect((await app.request('/api/platforms/self', { method: 'DELETE' })).status).toBe(404);
  });

  test('잘못된 self(표에 없는 id, 범위 밖 포트)로는 달지 못한다', () => {
    expect(() => appOf({ id: 'music' as 'dev', version: '1', port: 18777 }, NONE)).toThrow('알 수 없는 플랫폼');
    for (const port of [0, 65536, 8777.5]) {
      expect(() => appOf({ id: 'dev', version: '1', port }, NONE)).toThrow(RangeError);
    }
  });

  test('환경 타입이 있는 Hono 앱에도 단다', async () => {
    const app = new Hono<{ Variables: { user: string } }>();
    app.use(async (c, next) => {
      c.set('user', 'me');
      await next();
    });
    peerRoutes(app, { self: { id: 'dev', version: '3.8.0', port: 18777 }, opts: NONE });
    expect(await (await app.request('/api/platforms/self')).json()).toEqual({ id: 'dev', name: 'Dev Agent', version: '3.8.0' });
  });

  test('꺼 둔 인스턴스는 자기 소개에 답하지 않는다(404). 목록은 자기만 떠 있는 것으로 주고 discovery 는 false 다', async () => {
    const app = appOf({ id: 'research', version: '0.3.0', port: 18780 }, { ...NONE, enabled: false });
    expect((await app.request('/api/platforms/self')).status).toBe(404);
    const { platforms, discovery } = (await (await app.request('/api/platforms')).json()) as PlatformsResponse;
    expect(platforms.map((p) => [p.id, p.running])).toEqual([
      ['dev', false],
      ['research', true],
      ['video', false],
    ]);
    // 화면은 이 값으로 「다른 플랫폼 찾기를 꺼 두었습니다」를 보인다(다른 제품이 꺼진 것과 구별한다)
    expect(discovery).toBe(false);
  });

  test('discovery 는 선택 칸이다: 0.1.2 서버의 응답(칸 없음)도 PlatformsResponse 이고, 없으면 켜짐으로 본다', () => {
    // 타입 검사(bun run typecheck)가 이 대입을 지킨다. 필수 칸으로 바꾸면 여기서 깨진다
    const old: PlatformsResponse = { platforms: [] };
    const off = (res: PlatformsResponse): boolean => res.discovery === false;
    expect(off(old)).toBe(false);
    expect(off({ platforms: [], discovery: true })).toBe(false);
    expect(off({ platforms: [], discovery: false })).toBe(true);
  });
});

describe('자기 소개의 증명', () => {
  const refuse: PeerGet = async () => {
    throw new Error('연결 거부');
  };
  const RESEARCH: PlatformSelf = { id: 'research', version: '0.3.0', port: 18780 };
  const IDENTITY = { id: 'research', name: 'Research Agent', version: '0.3.0' };

  function provingOptions(): PeerOptions {
    return { runDir: mkdtempSync(join(root, 'proof-')), enabled: true, get: refuse };
  }

  test('nonce 를 주면 알림을 쓴 인스턴스는 그 토큰으로 만든 증명을 더한다(토큰은 응답에 나오지 않는다)', async () => {
    const opts = provingOptions();
    const app = appOf(RESEARCH, opts);
    const handle = announcePlatform(RESEARCH, opts);
    try {
      expect(await handle.written).toBe(true);
      const token = readAnnouncement('research', opts.runDir)!.token!;
      const nonce = newNonce();
      const res = await app.request(`/api/platforms/self?nonce=${nonce}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const text = await res.text();
      expect(text).not.toContain(token);
      expect(JSON.parse(text)).toEqual({ ...IDENTITY, proof: proofOf(token, 'research', 18780, nonce) });
      // 0.1.2 가 묻는 호출(nonce 없음)에는 예전 모양으로 답한다
      expect(await (await app.request('/api/platforms/self')).json()).toEqual(IDENTITY);
    } finally {
      handle.close();
    }
  });

  test('nonce 꼴이 틀리면 400 이다(아무 글이나 받아 계산하지 않는다)', async () => {
    const opts = provingOptions();
    const app = appOf(RESEARCH, opts);
    const handle = announcePlatform(RESEARCH, opts);
    try {
      expect(await handle.written).toBe(true);
      const nonce = newNonce();
      for (const query of [
        'nonce=',
        'nonce=abc',
        `nonce=${nonce.toUpperCase()}`,
        `nonce=${nonce}0`,
        `nonce=${nonce.slice(1)}g`,
        `nonce=${nonce}&nonce=${newNonce()}`,
        `nonce=${'x'.repeat(5000)}`,
      ]) {
        const res = await app.request(`/api/platforms/self?${query}`);
        expect(res.status, query.slice(0, 40)).toBe(400);
        expect(await res.text()).not.toContain('proof');
      }
    } finally {
      handle.close();
    }
  });

  test('알림을 쓰지 않은 인스턴스는 증명 없이 답한다(쓰기 전, 같은 제품의 다른 인스턴스가 쓴 알림, 끝난 뒤)', async () => {
    const opts = provingOptions();
    const app = appOf(RESEARCH, opts);
    const ask = async (): Promise<unknown> => (await app.request(`/api/platforms/self?nonce=${newNonce()}`)).json();
    expect(await ask()).toEqual(IDENTITY);
    // 같은 프로세스, 다른 포트의 알림(먼저 뜬 다른 인스턴스의 것)
    const other = announcePlatform({ ...RESEARCH, port: 18781 }, opts);
    expect(await other.written).toBe(true);
    expect(await ask()).toEqual(IDENTITY);
    other.close();
    const mine = announcePlatform(RESEARCH, opts);
    expect(await mine.written).toBe(true);
    expect(await ask()).toHaveProperty('proof');
    mine.close();
    expect(await ask()).toEqual(IDENTITY);
  });

  test('같은 포트를 가리켜도 다른 프로세스가 쓴 알림이면 그 토큰으로 증명하지 않는다(pid 를 본다)', async () => {
    const opts = provingOptions();
    const app = appOf(RESEARCH, opts);
    // 살아 있는 다른 프로세스의 pid 로, 이 인스턴스의 포트를 가리키는 알림을 심는다. 끌 때는 그 pid 로만 끈다
    const child = Bun.spawn([process.execPath, '--no-env-file', '-e', 'setInterval(() => {}, 1000)'], {
      cwd: root,
      stdout: 'ignore',
      stderr: 'ignore',
    });
    try {
      writeFileSync(
        join(opts.runDir, 'research.json'),
        JSON.stringify({
          id: 'research',
          url: 'http://127.0.0.1:18780/',
          pid: child.pid,
          token: '0123456789abcdef0123456789abcdef',
          proof: 'hmac-sha256',
        }),
        { encoding: 'utf8', mode: 0o600 },
      );
      expect(readAnnouncement('research', opts.runDir)).toMatchObject({ pid: child.pid, port: 18780, proof: true });
      expect(await (await app.request(`/api/platforms/self?nonce=${newNonce()}`)).json()).toEqual(IDENTITY);
    } finally {
      child.kill();
      await child.exited;
    }
  });
});

describe('목록을 함께 쓰고 잠깐 두기', () => {
  /** 연구의 알림을 그 pid 로 심는다(0.1.2 꼴: 증명 표시 없음). */
  function plantResearch(runDir: string, pid: number = process.pid): void {
    writeFileSync(join(runDir, 'research.json'), JSON.stringify({ id: 'research', url: 'http://127.0.0.1:18780/', pid }), 'utf8');
  }

  /** 연구의 알림을 심고(`pid` 가 null 이면 심지 않는다), 확인 호출 횟수를 세는 앱을 만든다. */
  function counted(
    extra: Partial<PeerRoutesDeps>,
    answer?: () => Promise<void>,
    pid: number | null = process.pid,
  ): { readonly app: Hono; readonly calls: () => number; readonly runDir: string } {
    const runDir = mkdtempSync(join(root, 'cache-'));
    if (pid !== null) {
      plantResearch(runDir, pid);
    }
    let calls = 0;
    const get: PeerGet = async () => {
      calls += 1;
      await answer?.();
      return { status: 200, body: `{"id":"research","version":"0.0.${calls}"}` };
    };
    return { app: appOf({ id: 'dev', version: '3.8.0', port: 18777 }, { runDir, enabled: true, get }, extra), calls: () => calls, runDir };
  }
  const researchOf = async (app: Hono): Promise<PlatformStatus> =>
    ((await (await app.request('/api/platforms')).json()) as PlatformsResponse).platforms[1]!;
  const versionOf = async (app: Hono): Promise<string | null> => (await researchOf(app)).version;

  test('동시에 온 요청은 확인 호출 한 번을 함께 쓴다', async () => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { app, calls } = counted({ cacheMs: 0 }, () => held);
    const all = Promise.all(Array.from({ length: 10 }, () => versionOf(app)));
    await Bun.sleep(20);
    expect(calls()).toBe(1);
    release();
    expect(await all).toEqual(Array.from({ length: 10 }, () => '0.0.1'));
    // 끝난 뒤의 요청은 다시 부른다(cacheMs 0)
    expect(await versionOf(app)).toBe('0.0.2');
  });

  test('결과를 2초 동안 둔다. 지나면 다시 부른다', async () => {
    let clock = 1000;
    const { app, calls } = counted({ now: () => clock });
    expect(await versionOf(app)).toBe('0.0.1');
    clock += 1999;
    expect(await versionOf(app)).toBe('0.0.1');
    expect(calls()).toBe(1);
    clock += 1;
    expect(await versionOf(app)).toBe('0.0.2');
    expect(calls()).toBe(2);
  });

  test('2초 안이어도 알림 파일이 사라졌으면 두었던 목록을 쓰지 않는다(꺼진 제품이 링크로 남지 않는다)', async () => {
    const clock = 1000;
    const { app, calls, runDir } = counted({ now: () => clock });
    expect(await researchOf(app)).toMatchObject({ running: true, port: 18780 });
    rmSync(join(runDir, 'research.json'));
    expect(await researchOf(app)).toMatchObject({ running: false, url: null, port: null });
    // 파일이 없으니 부르지 않았다. 꺼진 목록은 다시 2초 동안 둔다
    expect(calls()).toBe(1);
    expect(await researchOf(app)).toMatchObject({ running: false });
  });

  test('2초 안이어도 알림의 pid 가 죽었으면 두었던 목록을 쓰지 않는다(정리 없이 끝난 제품)', async () => {
    const clock = 1000;
    // 곧 끌 자식 프로세스의 pid 를 알림에 적는다. 끌 때는 그 pid 로만 끈다
    const child = Bun.spawn([process.execPath, '--no-env-file', '-e', 'setInterval(() => {}, 1000)'], {
      cwd: root,
      stdout: 'ignore',
      stderr: 'ignore',
    });
    try {
      const { app, calls } = counted({ now: () => clock }, undefined, child.pid);
      expect(await researchOf(app)).toMatchObject({ running: true });
      child.kill();
      await child.exited;
      expect(await researchOf(app)).toMatchObject({ running: false, url: null });
      expect(calls()).toBe(1);
    } finally {
      child.kill();
      await child.exited;
    }
  });

  test('2초 안이어도 새 알림이 생겼으면(다른 제품이 막 떴다) 다시 확인한다', async () => {
    const clock = 1000;
    const { app, calls, runDir } = counted({ now: () => clock }, undefined, null);
    expect(await researchOf(app)).toMatchObject({ running: false });
    expect(calls()).toBe(0);
    plantResearch(runDir);
    expect(await researchOf(app)).toMatchObject({ running: true, port: 18780 });
    expect(calls()).toBe(1);
    // 알림이 그대로면 두었던 목록을 쓴다
    expect(await researchOf(app)).toMatchObject({ running: true });
    expect(calls()).toBe(1);
  });

  test('cacheMs 가 0 이상의 유한한 수가 아니면 기본값(2초)을 쓴다', async () => {
    for (const cacheMs of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      let clock = 0;
      const { app, calls } = counted({ cacheMs, now: () => clock });
      await versionOf(app);
      clock = 1999;
      await versionOf(app);
      expect(calls()).toBe(1);
      clock = 2000;
      await versionOf(app);
      expect(calls()).toBe(2);
    }
  });
});

describe('진짜 서버 둘', () => {
  function sharedOptions(name: string): PeerOptions {
    const runDir = join(root, name);
    mkdirSync(runDir, { mode: 0o700 });
    return { runDir, enabled: true, timeoutMs: 2000 };
  }

  test('두 제품을 띄우면 서로 보인다(접근 보호를 지나서). 하나가 끝나면 고를 수 없게 된다', async () => {
    const opts = sharedOptions('pair');
    const dev = await start('dev', '3.8.0', opts);
    const research = await start('research', '0.3.0', opts);
    try {
      expect([dev.written, research.written]).toEqual([true, true]);
      const devPort = dev.listener.port;
      const researchPort = research.listener.port;
      expect(await platformsOf(devPort)).toEqual([
        {
          id: 'dev',
          name: 'Dev Agent',
          label: '개발',
          current: true,
          running: true,
          url: `http://127.0.0.1:${devPort}/`,
          port: devPort,
          version: '3.8.0',
        },
        {
          id: 'research',
          name: 'Research Agent',
          label: '연구',
          current: false,
          running: true,
          url: `http://127.0.0.1:${researchPort}/`,
          port: researchPort,
          version: '0.3.0',
        },
        { id: 'video', name: 'Video Agent', label: '영상', ...down },
      ]);
      expect((await platformsOf(researchPort)).map((p) => [p.id, p.current, p.running])).toEqual([
        ['dev', false, true],
        ['research', true, true],
        ['video', false, false],
      ]);

      await research.stop();
      expect((await platformsOf(devPort))[1]).toEqual({ id: 'research', name: 'Research Agent', label: '연구', ...down });
    } finally {
      await research.stop();
      await dev.stop();
    }
  });

  test('같은 제품을 둘 띄우면 먼저 뜬 것이 메뉴에 남는다. 나중 것이 끝나도 그대로다', async () => {
    const opts = sharedOptions('twice');
    const research = await start('research', '0.3.0', opts);
    const first = await start('dev', '3.8.0', opts);
    const second = await start('dev', '3.8.0', opts);
    try {
      expect([first.written, second.written]).toEqual([true, false]);
      expect((await platformsOf(research.listener.port))[0]).toMatchObject({ running: true, port: first.listener.port });
      await second.stop();
      expect((await platformsOf(research.listener.port))[0]).toMatchObject({ running: true, port: first.listener.port });
    } finally {
      await second.stop();
      await first.stop();
      await research.stop();
    }
  });

  test('그 포트에 다른 제품이 떠 있으면(id 불일치) 떠 있지 않은 것으로 보인다', async () => {
    const opts = sharedOptions('stale');
    const dev = await start('dev', '3.8.0', opts);
    const video = await start('video', '0.2.0', opts);
    try {
      // 연구의 알림이 영상의 포트를 가리킨다(pid 는 살아 있는 것)
      writeFileSync(
        join(opts.runDir, 'research.json'),
        JSON.stringify({
          id: 'research',
          name: 'Research Agent',
          version: '0.3.0',
          url: `http://127.0.0.1:${video.listener.port}/`,
          pid: process.pid,
        }),
        'utf8',
      );
      expect((await platformsOf(dev.listener.port)).map((p) => [p.id, p.running])).toEqual([
        ['dev', true],
        ['research', false],
        ['video', true],
      ]);
    } finally {
      await video.stop();
      await dev.stop();
    }
  });

  test('남은 알림의 포트에 꺼 둔 같은 제품(데모, e2e)이 떠도 떠 있는 것으로 보이지 않는다', async () => {
    const opts = sharedOptions('off');
    const dev = await start('dev', '3.8.0', opts);
    const demo = await start('research', '0.3.0', { ...opts, enabled: false });
    try {
      expect(demo.written).toBe(false);
      // 진짜 연구가 남긴 알림이 데모의 포트를 가리킨다(pid 는 살아 있는 것)
      writeFileSync(
        join(opts.runDir, 'research.json'),
        JSON.stringify({ id: 'research', url: `http://127.0.0.1:${demo.listener.port}/`, pid: process.pid }),
        'utf8',
      );
      expect((await fetch(`http://127.0.0.1:${demo.listener.port}/api/platforms/self`)).status).toBe(404);
      expect((await platformsOf(dev.listener.port)).map((p) => [p.id, p.running])).toEqual([
        ['dev', true],
        ['research', false],
        ['video', false],
      ]);
      // 데모 쪽은 찾지도 않는다
      expect((await platformsOf(demo.listener.port)).map((p) => [p.id, p.running])).toEqual([
        ['dev', false],
        ['research', true],
        ['video', false],
      ]);
    } finally {
      await demo.stop();
      await dev.stop();
    }
  });

  test('pid 재사용 행세: 진짜 제품이 남긴 알림(증명 표시)의 포트에서 id 만 맞춰 답하거나 진짜 제품의 증명을 옮겨 와도 떠 있지 않다', async () => {
    const opts = sharedOptions('impostor');
    const dev = await start('dev', '3.8.0', opts);
    const research = await start('research', '0.3.0', opts);
    // 행세하는 서버: relay 면 받은 nonce 를 진짜 연구에 물어 그 답(증명 포함)을 그대로 돌려준다
    let relay = false;
    const impostor = listen(0, async (req) => {
      const url = new URL(req.url);
      if (url.pathname !== PLATFORM_SELF_PATH) {
        return new Response(null, { status: 404 });
      }
      if (!relay) {
        return Response.json({ id: 'research', name: 'Research Agent', version: '0.3.0' });
      }
      const nonce = nonceOf(url.pathname + url.search);
      return new Response(await (await fetch(`http://127.0.0.1:${research.listener.port}${PLATFORM_SELF_PATH}?nonce=${nonce}`)).text(), {
        headers: { 'content-type': 'application/json' },
      });
    });
    try {
      expect([dev.written, research.written]).toEqual([true, true]);
      expect((await platformsOf(dev.listener.port))[1]).toMatchObject({ running: true, port: research.listener.port });
      // 연구가 정리 없이 끝나 알림이 남았고, 그 pid 를 다시 쓴 프로그램이 다른 포트에 떠 있다: 알림의 주소만 바꿔 흉내 낸다
      const note = JSON.parse(readFileSync(join(opts.runDir, 'research.json'), 'utf8')) as Record<string, unknown>;
      expect(note.proof).toBe('hmac-sha256');
      writeFileSync(join(opts.runDir, 'research.json'), JSON.stringify({ ...note, url: `http://127.0.0.1:${impostor.port}/` }), 'utf8');
      expect((await platformsOf(dev.listener.port))[1]).toEqual({ id: 'research', name: 'Research Agent', label: '연구', ...down });
      // 진짜 연구의 증명을 옮겨 와도 포트가 증명에 들어 있어 맞지 않는다
      relay = true;
      expect((await platformsOf(dev.listener.port))[1]).toEqual({ id: 'research', name: 'Research Agent', label: '연구', ...down });
    } finally {
      await impostor.server.stop(true);
      await research.stop();
      await dev.stop();
    }
  });

  test('섞인 판: 0.1.2 제품(증명 표시 없는 알림, 증명 없는 답)은 떠 있음으로 보이고, 0.1.2 가 묻는 호출(nonce 없음)에도 예전 모양으로 답한다', async () => {
    const opts = sharedOptions('mixed');
    const dev = await start('dev', '3.8.0', opts);
    // 0.1.2 의 연구: 자기 소개에 질의를 보지 않고 답하고, 알림에 proof 칸이 없다
    const legacy = listen(0, (req) =>
      new URL(req.url).pathname === PLATFORM_SELF_PATH
        ? Response.json({ id: 'research', name: 'Research Agent', version: '0.2.0' })
        : new Response(null, { status: 404 }),
    );
    try {
      writeFileSync(
        join(opts.runDir, 'research.json'),
        JSON.stringify({
          id: 'research',
          name: 'Research Agent',
          version: '0.2.0',
          url: `http://127.0.0.1:${legacy.port}/`,
          pid: process.pid,
          startedAt: '2026-12-13T00:00:00.000Z',
          token: '0123456789abcdef0123456789abcdef',
        }),
        { encoding: 'utf8', mode: 0o600 },
      );
      expect((await platformsOf(dev.listener.port))[1]).toMatchObject({ running: true, port: legacy.port, version: '0.2.0' });
      // 0.1.2 의 묻는 쪽은 nonce 없이 부른다: 예전 모양 그대로(증명 칸 없음)
      const old = await fetch(`http://127.0.0.1:${dev.listener.port}${PLATFORM_SELF_PATH}`);
      expect(old.status).toBe(200);
      expect(await old.json()).toEqual({ id: 'dev', name: 'Dev Agent', version: '3.8.0' });
    } finally {
      await legacy.server.stop(true);
      await dev.stop();
    }
  });

  test('증명을 붙인 자기 소개도 접근 보호(Host 확인)를 지난 뒤에 답한다', async () => {
    const opts = sharedOptions('host');
    const dev = await start('dev', '3.8.0', opts);
    try {
      const url = `http://127.0.0.1:${dev.listener.port}${PLATFORM_SELF_PATH}?nonce=${newNonce()}`;
      expect((await dev.handle(new Request(url, { headers: { host: 'evil.example' } }))).status).toBe(403);
      const ok = await dev.handle(new Request(url, { headers: { host: `127.0.0.1:${dev.listener.port}` } }));
      expect(ok.status).toBe(200);
      expect(await ok.json()).toHaveProperty('proof');
    } finally {
      await dev.stop();
    }
  });
});
