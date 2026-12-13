import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PLATFORM_SELF_PATH, type PlatformId, type PlatformStatus } from '../src/api/peers.ts';
import { type Handler, listen } from '../src/http/listen.ts';
import { type PeerFetch, type PeerOptions, type PlatformSelf, announcePlatform, listPlatforms, platformIdentity } from '../src/platform/peers.ts';

// 실제 `~/.forgestead` 는 건드리지 않는다. 시험마다 임시 폴더 아래의 새 폴더를 쓴다.
const root = mkdtempSync(join(tmpdir(), 'agent-core-peers-list-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const DEV: PlatformSelf = { id: 'dev', version: '3.8.0', port: 18777 };

let seq = 0;
function options(extra: Partial<PeerOptions> = {}): PeerOptions {
  seq += 1;
  const runDir = join(root, `run-${seq}`);
  mkdirSync(runDir, { recursive: true });
  return { runDir, enabled: true, timeoutMs: 2000, ...extra };
}

/** 알림 파일을 손으로 심는다. */
function plant(opts: PeerOptions, id: PlatformId, port: number | string, extra: Record<string, unknown> = {}): void {
  const url = typeof port === 'number' ? `http://127.0.0.1:${port}/` : port;
  writeFileSync(join(opts.runDir, `${id}.json`), JSON.stringify({ id, name: 'x', version: '0.0.1', url, pid: 4242, startedAt: 'x', ...extra }), 'utf8');
}

/** 부른 주소를 적어 두는 가짜 fetch. */
function recording(answer: (url: string) => Response | Promise<Response>): { readonly fetch: PeerFetch; readonly calls: string[]; readonly inits: unknown[] } {
  const calls: string[] = [];
  const inits: unknown[] = [];
  return {
    calls,
    inits,
    fetch: async (url, init) => {
      calls.push(url);
      inits.push({ redirect: init.redirect, headers: init.headers });
      return answer(url);
    },
  };
}

/** 자기 소개에 답하는 진짜 서버. */
function identityServer(self: Pick<PlatformSelf, 'id' | 'version'>): Handler {
  return (req) =>
    new URL(req.url).pathname === PLATFORM_SELF_PATH ? Response.json(platformIdentity({ ...self, port: 1 })) : new Response(null, { status: 404 });
}

const DOWN = { current: false, running: false, url: null, version: null };
const RESEARCH_DOWN: PlatformStatus = { id: 'research', name: 'Research Agent', label: '연구', ...DOWN };

describe('떠 있는 플랫폼 찾기', () => {
  test('알림 파일이 없으면 자기만 떠 있다(기본 포트를 추측해 부르지 않는다)', async () => {
    const fake = recording(() => Response.json({ id: 'research', version: '9' }));
    const list = await listPlatforms(DEV, options({ fetch: fake.fetch }));
    expect(list).toEqual([
      { id: 'dev', name: 'Dev Agent', label: '개발', current: true, running: true, url: 'http://127.0.0.1:18777/', version: '3.8.0' },
      { id: 'research', name: 'Research Agent', label: '연구', ...DOWN },
      { id: 'video', name: 'Video Agent', label: '영상', ...DOWN },
    ]);
    expect(fake.calls).toEqual([]);
  });

  test('자기 자신은 알림 파일이 있어도 부르지 않는다', async () => {
    const fake = recording(() => new Response(null, { status: 500 }));
    const opts = options({ fetch: fake.fetch });
    plant(opts, 'dev', 19999);
    const list = await listPlatforms(DEV, opts);
    expect(list[0]).toMatchObject({ id: 'dev', current: true, running: true, url: 'http://127.0.0.1:18777/' });
    expect(fake.calls).toEqual([]);
  });

  test('떠 있는 다른 제품은 주소와 버전이 나온다(진짜 서버, 알림 파일은 그 제품이 쓴 것)', async () => {
    const opts = options();
    const research = listen(0, identityServer({ id: 'research', version: '0.3.0' }));
    const handle = announcePlatform({ id: 'research', version: '0.3.0', port: research.port }, opts);
    try {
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

  test('확인 호출은 <주소>api/platforms/self 를 리다이렉트 없이 부른다. 버전은 응답의 것을 쓴다', async () => {
    const fake = recording((url) => Response.json({ id: url.includes(':18780/') ? 'research' : 'video', name: '<b>가짜</b>', version: '1.2.3' }));
    const opts = options({ fetch: fake.fetch });
    plant(opts, 'research', 18780);
    plant(opts, 'video', 18790);
    const list = await listPlatforms(DEV, opts);
    expect(fake.calls.sort()).toEqual(['http://127.0.0.1:18780/api/platforms/self', 'http://127.0.0.1:18790/api/platforms/self']);
    expect(fake.inits[0]).toEqual({ redirect: 'manual', headers: { accept: 'application/json' } });
    // 이름은 응답이 아니라 표의 것, 버전은 파일(0.0.1)이 아니라 응답의 것
    expect(list[1]).toMatchObject({ name: 'Research Agent', running: true, url: 'http://127.0.0.1:18780/', version: '1.2.3' });
    expect(list[2]).toMatchObject({ name: 'Video Agent', running: true, url: 'http://127.0.0.1:18790/', version: '1.2.3' });
  });

  test('응답의 버전이 이상하면 null 로 둔다(떠 있는 것은 맞다)', async () => {
    for (const version of [undefined, 7, '', 'v'.repeat(41), '<script>']) {
      const fake = recording(() => Response.json({ id: 'research', version }));
      const opts = options({ fetch: fake.fetch });
      plant(opts, 'research', 18780);
      expect((await listPlatforms(DEV, opts))[1]).toMatchObject({ running: true, version: null });
    }
  });

  test('확인 호출은 동시에 한다', async () => {
    const started: string[] = [];
    const release: Array<() => void> = [];
    const opts = options({
      fetch: (url) => {
        started.push(url);
        return new Promise<Response>((resolve) => release.push(() => resolve(Response.json({ id: url.includes(':18780/') ? 'research' : 'video' }))));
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
    const opts = options({ fetch: fake.fetch });
    plant(opts, 'research', url);
    expect((await listPlatforms(DEV, opts))[1]).toEqual(RESEARCH_DOWN);
    expect(fake.calls).toEqual([]);
  });

  test('깨진 JSON, 다른 제품의 id 가 든 파일은 부르지 않는다', async () => {
    const fake = recording(() => Response.json({ id: 'research', version: '1' }));
    const opts = options({ fetch: fake.fetch });
    writeFileSync(join(opts.runDir, 'research.json'), '{"id":"research","url":"http://127.0.0.1:18780/"', 'utf8');
    plant(opts, 'video', 18790, { id: 'research' });
    const list = await listPlatforms(DEV, opts);
    expect(list.map((p) => p.running)).toEqual([true, false, false]);
    expect(fake.calls).toEqual([]);
  });
});

describe('확인 실패', () => {
  async function researchWith(answer: (url: string) => Response | Promise<Response>): Promise<unknown> {
    const fake = recording(answer);
    const opts = options({ fetch: fake.fetch });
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

  test('fetch 가 던지면 떠 있지 않은 것으로 본다(던지지 않는다)', async () => {
    expect(
      await researchWith(() => {
        throw new TypeError('연결 거부');
      }),
    ).toEqual(down);
  });

  test('신호를 듣지 않는 fetch 가 끝나지 않아도 제한 시간에 끝난다', async () => {
    const opts = options({ timeoutMs: 40, fetch: () => new Promise<Response>(() => {}) });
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
    const redirecting = listen(0, () => new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${target.port}${PLATFORM_SELF_PATH}` } }));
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
    const opts = options({ enabled: false, fetch: fake.fetch });
    plant(opts, 'research', 18780);
    const list = await listPlatforms(DEV, opts);
    expect(list.map((p) => [p.id, p.current, p.running, p.url])).toEqual([
      ['dev', true, true, 'http://127.0.0.1:18777/'],
      ['research', false, false, null],
      ['video', false, false, null],
    ]);
    expect(fake.calls).toEqual([]);
  });
});
