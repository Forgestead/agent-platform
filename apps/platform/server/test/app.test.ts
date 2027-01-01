import { listen } from '@forgestead/agent-core/http/listen.ts';
import { MANIFEST_PATH, STATUS_PATH } from '@forgestead/contract/manifest.ts';
import { SEARCH_PATH } from '@forgestead/contract/search.ts';
import { RECEIVE_PATH } from '@forgestead/contract/transfer.ts';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { relocate } from '../src/http/gateway.ts';
import { platformPage } from '../src/http/pages.ts';
import { Manifests } from '../src/platforms/manifests.ts';
import { Search } from '../src/search.ts';
import { ORIGIN, rig } from './support/rig.ts';

const manifest = {
  contract: 1,
  id: 'dev',
  name: 'Dev Agent',
  label: '개발',
  version: '1.2.3',
  icon: 'M4 6h16',
  shortcuts: [{ label: '이슈', href: '/agent' }],
  search: '이슈',
  receives: ['issue', '나중에 생길 것'],
  home: '/home',
  phone: { block: [], allow: [] },
};
const turn = { id: 't1', title: '확인', href: '/agent#s=1', at: '2026-12-23T00:00:00.000Z', ask: '설계 확인', place: null };
const project = {
  id: 'repo',
  title: 'acme/shop',
  href: '/agent#s=1',
  at: turn.at,
  steps: ['분석'],
  step: 0,
  now: null,
  next: { text: '설계 확인', href: '/agent#s=1', mine: true },
  auto: null,
};
const status = { contract: 1, health: { state: 'ok', message: null }, turns: [turn], projects: [project], jobs: [], notices: [] };
const answers: Record<string, unknown> = { [MANIFEST_PATH]: manifest, [STATUS_PATH]: status };

const hit = { id: 'issue-1', kind: '이슈', title: '로그인', place: null, snippet: null, href: '/agent#s=1', at: turn.at };
answers[`${SEARCH_PATH}?q=${encodeURIComponent('로그 인')}`] = { contract: 1, hits: [hit], total: 40 };

answers[`${RECEIVE_PATH}?kind=issue`] = { places: ['acme/shop'], blocked: null };

const r = rig({ installed: ['dev', 'research'], read: (_port, path) => Promise.resolve(answers[path]) });
beforeAll(async () => {
  await r.supervisor.start('dev');
});
afterAll(() => r.close());

const HTML = { Accept: 'text/html' };

test('보내기: 그 종류를 받는, 켜진 플랫폼만 준다', async () => {
  const of = async (kind: string) => (await r.call(`/api/receivers?kind=${kind}`)).json();
  expect(await of('issue')).toEqual({ receivers: [{ id: 'dev', label: '개발', places: ['acme/shop'], blocked: null }] });
  expect(await of('video')).toEqual({ receivers: [] });
});

test('설정으로 합친 「플랫폼」 화면의 옛 주소는 설정으로 간다', async () => {
  const res = await r.call('/platforms', { headers: HTML });
  expect([res.status, res.headers.get('location')]).toEqual([302, '/settings#platforms']);
});

describe('플랫폼으로 넘기기', () => {
  test('앞부분을 떼고 보내고, Origin 은 있을 때만 플랫폼의 것으로 바꾼다', async () => {
    const { port } = r.supervisor.view('dev');
    const own = `127.0.0.1:${port}`;
    const page = await r.post('/dev/api/x?a=%2F', { body: 'hello' });
    expect(await page.json()).toEqual({
      method: 'POST',
      path: '/api/x?a=%2F',
      origin: `http://${own}`,
      host: own,
      size: 5,
      runMode: 'shell',
    });
    expect(await (await r.call('/dev/api/x', { method: 'POST' })).json()).toMatchObject({ origin: null, size: 0 });
  });

  test('다른 사이트의 요청과 다른 이름으로 온 요청은 넘기지 않는다', async () => {
    const evil = await r.call('/dev/api/x', { method: 'POST', headers: { Origin: 'http://evil.example' } });
    const rebound = await r.call('/dev/api/x', { headers: { Host: 'evil.example' } });
    expect([evil.status, rebound.status]).toEqual([403, 403]);
  });

  test('화면 문서는 앞부분에 맞게 고치고 이동도 따라간다', async () => {
    const html = await (await r.call('/dev/agent', { headers: HTML })).text();
    expect(html).toContain('<meta name="shell-base" content="/dev">');
    expect(html).toContain('src="/dev/app/a.js"');
    expect(html).toContain('href="//x.example"');
    expect((await r.call('/dev/old')).headers.get('location')).toBe('/dev/agent');
    expect((await r.call('/dev?x=1')).headers.get('location')).toBe('/dev/?x=1');
  });

  test('실시간 흐름은 끝나기를 기다리지 않고 온다', async () => {
    const res = await r.call('/dev/api/stream');
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: 1\n\n');
    await reader.cancel();
  });

  test('탭을 닫으면 플랫폼 쪽 흐름도 닫히고 틀은 그대로다', async () => {
    const shell = listen(0, r.handler);
    try {
      const tab = new AbortController();
      const res = await fetch(`http://127.0.0.1:${shell.port}/dev/api/stream`, { signal: tab.signal });
      await res.body!.getReader().read();
      const open = async () => (await r.call('/dev/api/streams')).json();
      const before = (await open()) as number;
      tab.abort();
      for (let i = 0; i < 100 && (await open()) === before; i += 1) {
        await Bun.sleep(20);
      }
      expect(await open()).toBe(before - 1);
    } finally {
      await shell.server.stop(true);
    }
  });

  test('꺼져 있으면 화면에는 안내를, API 에는 503 을 준다', async () => {
    const page = await r.call('/research/', { headers: HTML });
    expect([page.status, page.headers.get('content-type')]).toEqual([503, 'text/html;charset=utf-8']);
    expect(await (await r.call('/research/api/x')).json()).toEqual({ ok: false, result: '연구 플랫폼이 실행 중이 아닙니다.' });
  });

  test('주소 바꾸기', () => {
    expect(relocate('http://127.0.0.1:9/a?b', 'dev', 9)).toBe('/dev/a?b');
    expect(relocate('https://github.com/x', 'dev', 9)).toBe('https://github.com/x');
    expect(relocate('//github.com/x', 'dev', 9)).toBe('//github.com/x');
    const page = platformPage('<head lang="ko"><link href="data:x"><a data-src="/q">', 'dev');
    expect(page).toStartWith('<head lang="ko">\n    <meta name="shell-base" content="/dev">');
    expect(page).toEndWith('<script type="module" src="/app/rail.js"></script><link href="data:x"><a data-src="/q">');
  });
});

describe('틀의 API', () => {
  test('상태를 모아 틀의 주소로 바꿔 준다', async () => {
    const body = (await (await r.call('/api/overview')).json()) as { platforms: unknown[] };
    expect(body.platforms).toMatchObject([
      {
        id: 'dev',
        state: 'running',
        icon: 'M4 6h16',
        home: '/dev/home',
        problem: null,
        shortcuts: [{ label: '이슈', href: '/dev/agent' }],
        status: { turns: [{ href: '/dev/agent#s=1' }], projects: [{ href: '/dev/agent#s=1', next: { href: '/dev/agent#s=1' } }] },
      },
      { id: 'research', state: 'stopped', shortcuts: [], status: null, problem: null },
      { id: 'video', state: 'missing' },
    ]);
  });

  test('검색: 켜진 플랫폼에 묻고, 꺼졌거나 답하지 못한 플랫폼은 까닭을 준다', async () => {
    const search = async (q: string) => (await r.call(`/api/search?q=${encodeURIComponent(q)}`)).json();
    const off = { id: 'research', state: 'off', hits: [], total: 0 };
    expect(await search('로그 인')).toEqual({
      platforms: [{ id: 'dev', state: 'ok', hits: [{ ...hit, href: '/dev/agent#s=1' }], total: 40 }, off],
    });
    expect(await search('다른 말')).toEqual({ platforms: [{ id: 'dev', state: 'error', hits: [], total: 0 }, off] });
    expect(await search('a')).toEqual({ platforms: [] });
  });

  test('검색을 모르는 옛 버전에는 묻지 않는다', async () => {
    const { search: _, ...old } = manifest;
    const find = new Search(
      () => [r.supervisor.view('dev')],
      new Manifests(() => Promise.resolve(old)),
      () => Promise.reject(new Error('묻지 않아야 한다')),
    );
    expect((await find.find('로그인')).platforms).toEqual([{ id: 'dev', state: 'old', hits: [], total: 0 }]);
  });

  test('켜고 끄기는 화면에서만', async () => {
    const put = (id: string, body: unknown, headers: Record<string, string> = { Origin: ORIGIN }) =>
      r.call(`/api/platforms/${id}`, { method: 'PUT', headers, body: JSON.stringify(body) });
    expect((await put('research', { enabled: true }, {})).status).toBe(403);
    expect(r.supervisor.view('research').state).toBe('stopped');
    expect(await (await put('research', { enabled: true })).json()).toMatchObject({ id: 'research', state: 'running', enabled: true });
    expect(await (await put('research', { enabled: false })).json()).toMatchObject({ state: 'stopped', enabled: false });
    expect((await put('research', { enabled: 'no' })).status).toBe(400);
    expect((await put('video', { enabled: true })).status).toBe(404);
    expect((await put('nope', { enabled: true })).status).toBe(404);
  });

  test('폰 등록과 승인도 화면에서만 한다. 상태를 바꾸지 않는 읽기는 받는다', async () => {
    const answers = await Promise.all([
      r.call('/api/mobile/pairings', { method: 'POST' }),
      r.call('/api/mobile/devices/x/approve', { method: 'POST' }),
      r.call('/api/mobile/devices/x', { method: 'DELETE' }),
      r.call('/api/mobile/settings', { method: 'PATCH', body: '{"confirmRequired":false}' }),
      r.call('/api/mobile/pairings', { method: 'POST', headers: { Origin: 'http://evil.example' } }),
      r.post('/api/mobile/pairings'),
      r.call('/api/mobile'),
    ]);
    expect(answers.map((a) => a.status)).toEqual([403, 403, 403, 403, 403, 201, 200]);
  });

  test('Claude Code 연결: 누구나 읽고, 다시 확인은 화면에서만', async () => {
    expect(await (await r.call('/api/claude')).json()).toMatchObject({ state: 'signed-out', version: '2.1.0' });
    expect((await r.call('/api/claude/check', { method: 'POST' })).status).toBe(403);
    expect((await r.post('/api/claude/check')).status).toBe(200);
  });
});
