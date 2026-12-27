import { expect, test } from 'bun:test';

import { DownloadError, type DownloadLimits, downloadPublic } from '../src/http/public-download.ts';

const limits = (over: Partial<DownloadLimits> = {}): DownloadLimits => ({
  accept: 'text/html',
  timeoutMs: 5_000,
  maxBytes: 1_000,
  lookup: async () => ['93.184.216.34'],
  ...over,
});

test('Accept를 보내고, 받은 내용과 헤더와 마지막 주소를 돌려준다', async () => {
  const seen: [string, string | null][] = [];
  const got = await downloadPublic(
    'http://docs.example/a',
    limits({
      fetch: async (url, init) => {
        seen.push([url, new Headers(init.headers).get('accept')]);
        return url.endsWith('/a')
          ? new Response(null, { status: 301, headers: { location: 'https://docs.example/b' } })
          : new Response('<p>hi</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
      },
    }),
  );
  expect(seen).toEqual([
    ['http://docs.example/a', 'text/html'],
    ['https://docs.example/b', 'text/html'],
  ]);
  expect(new TextDecoder().decode(got.bytes)).toBe('<p>hi</p>');
  expect(got.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(got.url.href).toBe('https://docs.example/b');
});

test('내부망으로 가는 리다이렉트, 크기 초과, 오류 응답, 시간 초과를 거부한다', async () => {
  const refused = async (fetch: DownloadLimits['fetch'], over: Partial<DownloadLimits> = {}) => {
    const e = await downloadPublic('https://docs.example/a', limits({ fetch, ...over })).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DownloadError);
    return (e as Error).message;
  };
  expect(await refused(async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }))).toContain('내부망');
  expect(await refused(async () => new Response('x'.repeat(1_001)))).toContain('너무 큽니다');
  expect(await refused(async () => new Response('', { status: 404 }))).toContain('404');
  expect(
    await refused(
      (_, init) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
      { timeoutMs: 20 },
    ),
  ).toContain('시간 안에');
});
