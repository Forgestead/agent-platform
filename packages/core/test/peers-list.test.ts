import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { PLATFORM_SELF_PATH, type PlatformId, type PlatformStatus } from '../src/api/peers.ts';
import { listen, type Listener } from '../src/http/listen.ts';
import { peerRoutes } from '../src/http/peer-routes.ts';
import { proofOf } from '../src/platform/peer-proof.ts';
import { announcePlatform, listPlatforms, type PeerGet, type PeerOptions, type PlatformSelf } from '../src/platform/peers.ts';
import { nonceOf } from './support/fake-peer.ts';

// 실제 `~/.forgestead` 는 건드리지 않는다. 시험마다 임시 폴더 아래의 새 폴더를 쓴다.
const root = mkdtempSync(join(tmpdir(), 'agent-core-peers-list-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const DEV: PlatformSelf = { id: 'dev', version: '3.8.0', port: 18777 };
const POSIX = process.platform !== 'win32';
/** 어떤 OS 에서도 프로세스가 될 수 없는 pid(Linux, macOS 의 상한 밖이고 Windows 의 4 의 배수도 아니다). */
const DEAD_PID = 0x7fffffff;

let seq = 0;
function options(extra: Partial<PeerOptions> = {}): PeerOptions {
  seq += 1;
  const runDir = join(root, `run-${seq}`);
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  return { runDir, enabled: true, timeoutMs: 2000, ...extra };
}

/** 알림 파일을 손으로 심는다. pid 는 살아 있는 것(이 프로세스)이다. */
function plant(opts: PeerOptions, id: PlatformId, port: number | string, extra: Record<string, unknown> = {}): void {
  const url = typeof port === 'number' ? `http://127.0.0.1:${port}/` : port;
  const body = { id, name: 'x', version: '0.0.1', url, pid: process.pid, startedAt: 'x', ...extra };
  writeFileSync(join(opts.runDir, `${id}.json`), JSON.stringify(body), 'utf8');
}

/**
 * 부른 주소를 적어 두는 가짜 확인 호출. 답은 `Response` 로 적는다(받는 `url` 에는 질의가 붙어 있다).
 * `calls` 에는 질의를 뺀 주소를, `paths` 에는 질의까지 든 경로를 적는다.
 */
function recording(answer: (url: string) => Response | Promise<Response>): {
  readonly get: PeerGet;
  readonly calls: string[];
  readonly paths: string[];
} {
  const calls: string[] = [];
  const paths: string[] = [];
  return {
    calls,
    paths,
    get: async (port, path) => {
      const url = `http://127.0.0.1:${port}${path}`;
      calls.push(url.split('?')[0]!);
      paths.push(path);
      const res = await answer(url);
      return { status: res.status, body: await res.text() };
    },
  };
}

/** 진짜 제품처럼 띄운다: 빈 포트를 잡고 core 의 라우트를 단다(알리기는 부르는 쪽이 한다). */
function productServer(id: PlatformId, version: string, opts: PeerOptions): { readonly listener: Listener; readonly self: PlatformSelf } {
  const listener = listen(0);
  const self: PlatformSelf = { id, version, port: listener.port };
  const app = new Hono();
  peerRoutes(app, { self, opts, cacheMs: 0 });
  listener.serve((req) => app.fetch(req));
  return { listener, self };
}

const DOWN = { current: false, running: false, url: null, port: null, version: null };
const RESEARCH_DOWN: PlatformStatus = { id: 'research', name: 'Research Agent', label: '연구', ...DOWN };

describe('떠 있는 플랫폼 찾기', () => {
  test('알림 파일이 없으면 자기만 떠 있다(기본 포트를 추측해 부르지 않는다)', async () => {
    const fake = recording(() => Response.json({ id: 'research', version: '9' }));
    const list = await listPlatforms(DEV, options({ get: fake.get }));
    expect(list).toEqual([
      {
        id: 'dev',
        name: 'Dev Agent',
        label: '개발',
        current: true,
        running: true,
        url: 'http://127.0.0.1:18777/',
        port: 18777,
        version: '3.8.0',
      },
      { id: 'research', name: 'Research Agent', label: '연구', ...DOWN },
      { id: 'video', name: 'Video Agent', label: '영상', ...DOWN },
    ]);
    expect(fake.calls).toEqual([]);
  });

  test('자기 자신은 알림 파일이 있어도 부르지 않는다', async () => {
    const fake = recording(() => new Response(null, { status: 500 }));
    const opts = options({ get: fake.get });
    plant(opts, 'dev', 19999);
    const list = await listPlatforms(DEV, opts);
    expect(list[0]).toMatchObject({ id: 'dev', current: true, running: true, url: 'http://127.0.0.1:18777/', port: 18777 });
    expect(fake.calls).toEqual([]);
  });

  test('떠 있는 다른 제품은 주소와 버전이 나온다(진짜 서버, 알림 파일은 그 제품이 쓴 것)', async () => {
    const opts = options();
    const { listener: research, self } = productServer('research', '0.3.0', opts);
    const handle = announcePlatform(self, opts);
    try {
      expect(await handle.written).toBe(true);
      const list = await listPlatforms(DEV, opts);
      expect(list.map((p) => [p.id, p.current, p.running])).toEqual([
        ['dev', true, true],
        ['research', false, true],
        ['video', false, false],
      ]);
      expect(list[1]).toEqual({
        id: 'research',
        name: 'Research Agent',
        label: '연구',
        current: false,
        running: true,
        url: `http://127.0.0.1:${research.port}/`,
        port: research.port,
        version: '0.3.0',
      });
      // 연구 쪽에서 보면 자기가 current 이고 개발은 알림 파일이 없어 떠 있지 않다
      const fromResearch = await listPlatforms({ id: 'research', version: '0.3.0', port: research.port }, opts);
      expect(fromResearch.map((p) => [p.id, p.current, p.running])).toEqual([
        ['dev', false, false],
        ['research', true, true],
        ['video', false, false],
      ]);
      // 끝나면서 알림을 지우면 다시 떠 있지 않은 것으로 보인다
      handle.close();
      expect((await listPlatforms(DEV, opts))[1]).toMatchObject({ running: false, url: null });
    } finally {
      handle.close();
      await research.server.stop(true);
    }
  });

  test('확인 호출은 알림 파일의 포트로 /api/platforms/self 를 부른다. 버전은 응답의 것을 쓴다', async () => {
    const fake = recording((url) =>
      Response.json({ id: url.includes(':18780/') ? 'research' : 'video', name: '<b>가짜</b>', version: '1.2.3' }),
    );
    const opts = options({ get: fake.get });
    plant(opts, 'research', 18780);
    plant(opts, 'video', 18790);
    const list = await listPlatforms(DEV, opts);
    expect(fake.calls.sort()).toEqual(['http://127.0.0.1:18780/api/platforms/self', 'http://127.0.0.1:18790/api/platforms/self']);
    // 이름은 응답이 아니라 표의 것, 버전은 파일(0.0.1)이 아니라 응답의 것
    expect(list[1]).toMatchObject({ name: 'Research Agent', running: true, url: 'http://127.0.0.1:18780/', port: 18780, version: '1.2.3' });
    expect(list[2]).toMatchObject({ name: 'Video Agent', running: true, url: 'http://127.0.0.1:18790/', port: 18790, version: '1.2.3' });
  });

  test('응답의 버전이 이상하면 null 로 둔다(떠 있는 것은 맞다)', async () => {
    for (const version of [undefined, 7, '', 'v'.repeat(41), '<script>']) {
      const fake = recording(() => Response.json({ id: 'research', version }));
      const opts = options({ get: fake.get });
      plant(opts, 'research', 18780);
      expect((await listPlatforms(DEV, opts))[1]).toMatchObject({ running: true, version: null });
    }
  });

  test('확인 호출은 동시에 한다', async () => {
    const started: number[] = [];
    const release: Array<() => void> = [];
    const opts = options({
      get: (port) => {
        started.push(port);
        return new Promise((resolve) =>
          release.push(() => resolve({ status: 200, body: JSON.stringify({ id: port === 18780 ? 'research' : 'video' }) })),
        );
      },
    });
    plant(opts, 'research', 18780);
    plant(opts, 'video', 18790);
    const pending = listPlatforms(DEV, opts);
    await Bun.sleep(20);
    // 어느 것도 답하지 않았는데 둘 다 불렀다
    expect(started).toHaveLength(2);
    for (const go of release) {
      go();
    }
    expect((await pending).map((p) => p.running)).toEqual([true, true, true]);
  });
});

describe('심어 놓은 알림 파일', () => {
  test.each([
    ['바깥 호스트', 'http://example.com:8780/'],
    ['https', 'https://127.0.0.1:8780/'],
    ['localhost', 'http://localhost:8780/'],
    ['다른 경로', 'http://127.0.0.1:8780/admin/'],
    ['포트 범위 밖', 'http://127.0.0.1:70000/'],
    ['포트 없음', 'http://127.0.0.1/'],
    ['자격 증명', 'http://user:pw@127.0.0.1:8780/'],
    ['호스트처럼 보이는 자격 증명', 'http://127.0.0.1:8780@example.com/'],
  ])('주소가 %s 이면 부르지 않고 떠 있지 않은 것으로 본다', async (_name, url) => {
    const fake = recording(() => Response.json({ id: 'research', version: '1' }));
    const opts = options({ get: fake.get });
    plant(opts, 'research', url);
    expect((await listPlatforms(DEV, opts))[1]).toEqual(RESEARCH_DOWN);
    expect(fake.calls).toEqual([]);
  });

  test('깨진 JSON, 다른 제품의 id 가 든 파일은 부르지 않는다', async () => {
    const fake = recording(() => Response.json({ id: 'research', version: '1' }));
    const opts = options({ get: fake.get });
    writeFileSync(join(opts.runDir, 'research.json'), '{"id":"research","url":"http://127.0.0.1:18780/"', 'utf8');
    plant(opts, 'video', 18790, { id: 'research' });
    const list = await listPlatforms(DEV, opts);
    expect(list.map((p) => p.running)).toEqual([true, false, false]);
    expect(fake.calls).toEqual([]);
  });
});

describe('죽은 제품이 남긴 알림', () => {
  test('pid 가 죽은 알림은 부르지 않고 떠 있지 않은 것으로 본다(그 포트에 그 제품 행세를 하는 것이 떠 있어도)', async () => {
    const fake = recording(() => Response.json({ id: 'research', version: '1' }));
    const opts = options({ get: fake.get });
    plant(opts, 'research', 18780, { pid: DEAD_PID });
    plant(opts, 'video', 18790);
    const list = await listPlatforms(DEV, opts);
    expect(list[1]).toEqual(RESEARCH_DOWN);
    expect(fake.calls).toEqual(['http://127.0.0.1:18790/api/platforms/self']);
  });

  test.skipIf(!POSIX)('알림 폴더가 링크면 읽지도 부르지도 않는다', async () => {
    const fake = recording(() => Response.json({ id: 'research', version: '1' }));
    const real = options();
    plant(real, 'research', 18780);
    const link = join(root, 'linked-run');
    symlinkSync(real.runDir, link);
    const list = await listPlatforms(DEV, { runDir: link, enabled: true, get: fake.get });
    expect(list.map((p) => p.running)).toEqual([true, false, false]);
    expect(fake.calls).toEqual([]);
  });
});

describe('제한 시간', () => {
  test('양의 유한한 수가 아니면 기본값(700ms)을 쓴다', async () => {
    for (const timeoutMs of [Number.NaN, Number.POSITIVE_INFINITY, -5, 0]) {
      const opts = options({
        timeoutMs,
        get: async () => {
          // 1ms 로 바뀌면 이 답을 기다리지 못한다
          await Bun.sleep(60);
          return { status: 200, body: '{"id":"research"}' };
        },
      });
      plant(opts, 'research', 18780);
      expect((await listPlatforms(DEV, opts))[1]).toMatchObject({ running: true });
    }
  });

  test('잘못된 self 는 거부된다', async () => {
    await expect(listPlatforms({ id: 'dev', version: '1', port: 0 }, options())).rejects.toThrow(RangeError);
    await expect(listPlatforms({ id: 'music' as 'dev', version: '1', port: 18777 }, options())).rejects.toThrow('알 수 없는 플랫폼');
  });
});

describe('확인 실패', () => {
  async function researchWith(answer: (url: string) => Response | Promise<Response>): Promise<unknown> {
    const fake = recording(answer);
    const opts = options({ get: fake.get });
    plant(opts, 'research', 18780);
    const list = await listPlatforms(DEV, opts);
    expect(fake.calls).toEqual(['http://127.0.0.1:18780/api/platforms/self']);
    return list[1];
  }
  const down = RESEARCH_DOWN;

  test('그 포트에 다른 제품이 떠 있으면(id 불일치) 떠 있지 않은 것으로 본다', async () => {
    expect(await researchWith(() => Response.json({ id: 'video', name: 'Video Agent', version: '0.2.0' }))).toEqual(down);
  });

  test('200 이 아닌 응답, JSON 이 아닌 응답, 객체가 아닌 JSON', async () => {
    expect(await researchWith(() => Response.json({ id: 'research' }, { status: 404 }))).toEqual(down);
    expect(await researchWith(() => Response.json({ id: 'research' }, { status: 201 }))).toEqual(down);
    expect(await researchWith(() => new Response('<!doctype html><title>다른 서버</title>'))).toEqual(down);
    expect(await researchWith(() => Response.json('research'))).toEqual(down);
    expect(await researchWith(() => Response.json(null))).toEqual(down);
    expect(await researchWith(() => Response.json({ platforms: [] }))).toEqual(down);
  });

  test('확인 호출이 던지면 떠 있지 않은 것으로 본다(던지지 않는다)', async () => {
    expect(
      await researchWith(() => {
        throw new TypeError('연결 거부');
      }),
    ).toEqual(down);
  });

  test('신호를 듣지 않는 확인 호출이 끝나지 않아도 제한 시간에 끝난다', async () => {
    const opts = options({ timeoutMs: 40, get: () => new Promise(() => {}) });
    plant(opts, 'research', 18780);
    plant(opts, 'video', 18790);
    const began = performance.now();
    const list = await listPlatforms(DEV, opts);
    expect(list.map((p) => p.running)).toEqual([true, false, false]);
    expect(performance.now() - began).toBeLessThan(1500);
  });

  test('아무도 듣지 않는 포트(죽은 제품이 남긴 파일)', async () => {
    const gone = listen(0);
    const port = gone.port;
    await gone.server.stop(true);
    const opts = options();
    plant(opts, 'research', port);
    expect((await listPlatforms(DEV, opts))[1]).toEqual(down);
  });

  test('답이 늦은 진짜 서버는 제한 시간에 끊는다', async () => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = listen(0, async () => {
      await held;
      return Response.json({ id: 'research', version: '1' });
    });
    try {
      const opts = options({ timeoutMs: 60 });
      plant(opts, 'research', slow.port);
      const began = performance.now();
      expect((await listPlatforms(DEV, opts))[1]).toEqual(down);
      expect(performance.now() - began).toBeLessThan(1500);
    } finally {
      release();
      await slow.server.stop(true);
    }
  });

  test('리다이렉트는 따르지 않는다(옮겨 간 곳이 맞는 id 로 답해도)', async () => {
    let followed = 0;
    const target = listen(0, () => {
      followed += 1;
      return Response.json({ id: 'research', version: '1' });
    });
    const redirecting = listen(
      0,
      () => new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${target.port}${PLATFORM_SELF_PATH}` } }),
    );
    try {
      const opts = options();
      plant(opts, 'research', redirecting.port);
      expect((await listPlatforms(DEV, opts))[1]).toEqual(down);
      expect(followed).toBe(0);
    } finally {
      await redirecting.server.stop(true);
      await target.server.stop(true);
    }
  });
});

describe('꺼 두기', () => {
  test('꺼져 있으면 알림 파일이 있어도 읽지도 부르지도 않는다', async () => {
    const fake = recording(() => Response.json({ id: 'research', version: '1' }));
    const opts = options({ enabled: false, get: fake.get });
    plant(opts, 'research', 18780);
    const list = await listPlatforms(DEV, opts);
    expect(list.map((p) => [p.id, p.current, p.running, p.url, p.port])).toEqual([
      ['dev', true, true, 'http://127.0.0.1:18777/', 18777],
      ['research', false, false, null, null],
      ['video', false, false, null, null],
    ]);
    expect(fake.calls).toEqual([]);
  });
});

describe('확인 호출의 증명(pid 를 다시 쓴 프로그램의 행세 막기)', () => {
  const TOKEN = '0123456789abcdef0123456789abcdef';

  /** 0.1.3 꼴의 알림: 증명 표시와 토큰이 있다. */
  function plantProven(opts: PeerOptions, extra: Record<string, unknown> = {}): void {
    plant(opts, 'research', 18780, { token: TOKEN, proof: 'hmac-sha256', ...extra });
  }

  test('확인 호출마다 새 nonce 를 질의로 붙인다', async () => {
    const fake = recording(() => Response.json({ id: 'research' }));
    const opts = options({ get: fake.get });
    plant(opts, 'research', 18780);
    await listPlatforms(DEV, opts);
    await listPlatforms(DEV, opts);
    const nonces = fake.paths.map((path) => /^\/api\/platforms\/self\?nonce=([0-9a-f]{32})$/.exec(path)?.[1]);
    expect(nonces).toHaveLength(2);
    expect(nonces).not.toContain(undefined);
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  test('증명 표시가 있는 알림: 알림의 토큰으로 만든 맞는 증명이 오면 떠 있다', async () => {
    const fake = recording((url) =>
      Response.json({ id: 'research', version: '0.3.0', proof: proofOf(TOKEN, 'research', 18780, nonceOf(url)!) }),
    );
    const opts = options({ get: fake.get });
    plantProven(opts);
    expect((await listPlatforms(DEV, opts))[1]).toMatchObject({ running: true, port: 18780, version: '0.3.0' });
  });

  test.each([
    ['증명 없음(0.1.2 제품이나 아무 프로그램)', (): unknown => undefined],
    ['아무 값', (): unknown => 'f'.repeat(64)],
    ['다른 토큰으로 만든 것', (nonce: string): unknown => proofOf('f'.repeat(32), 'research', 18780, nonce)],
    ['다른 포트의 것(옮겨 온 답)', (nonce: string): unknown => proofOf(TOKEN, 'research', 18781, nonce)],
    ['다른 제품의 것', (nonce: string): unknown => proofOf(TOKEN, 'video', 18780, nonce)],
    ['다른 nonce 의 것(지난 답)', (): unknown => proofOf(TOKEN, 'research', 18780, '0'.repeat(32))],
    ['대문자', (nonce: string): unknown => proofOf(TOKEN, 'research', 18780, nonce).toUpperCase()],
    ['글이 아님', (): unknown => 42],
  ])('증명 표시가 있는 알림: 같은 id 로 답해도 증명이 %s 이면 떠 있지 않다', async (_name, proof) => {
    const fake = recording((url) => Response.json({ id: 'research', version: '1', proof: proof(nonceOf(url) ?? '0'.repeat(32)) }));
    const opts = options({ get: fake.get });
    plantProven(opts);
    expect((await listPlatforms(DEV, opts))[1]).toEqual(RESEARCH_DOWN);
    expect(fake.calls).toEqual(['http://127.0.0.1:18780/api/platforms/self']);
  });

  test('증명 표시가 있는데 토큰이 없거나 꼴이 틀리면 부르지 않고 떠 있지 않다', async () => {
    for (const token of [undefined, null, 'ABCDEF', TOKEN.toUpperCase()]) {
      const fake = recording(() => Response.json({ id: 'research', version: '1' }));
      const opts = options({ get: fake.get });
      plantProven(opts, { token });
      expect((await listPlatforms(DEV, opts))[1]).toEqual(RESEARCH_DOWN);
      expect(fake.calls).toEqual([]);
    }
  });

  test('0.1.2 가 쓴 알림(증명 표시 없음)은 예전처럼 id 만 맞으면 떠 있다(섞인 판에서 옛 제품이 꺼짐으로 보이지 않게, 검증 없음)', async () => {
    for (const proof of [undefined, 'f'.repeat(64), 42]) {
      const fake = recording(() => Response.json({ id: 'research', version: '0.2.0', proof }));
      const opts = options({ get: fake.get });
      plant(opts, 'research', 18780, { token: TOKEN });
      expect((await listPlatforms(DEV, opts))[1]).toMatchObject({ running: true, version: '0.2.0' });
    }
  });
});
