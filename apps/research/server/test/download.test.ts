import { expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { type DownloadDeps, DownloadError, downloadPdf } from '../src/reference/download.ts';

const PDF = tinyPdf(['paper']);
const PUBLIC = async () => ['93.184.216.34'];

/** 주소마다 정해진 응답을 주는 가짜 fetch. 받은 주소와 옵션을 남긴다. */
function fakeFetch(routes: Record<string, () => Response>): { fetch: NonNullable<DownloadDeps['fetch']>; seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    fetch: async (url, init) => {
      seen.push(url);
      expect(init.redirect).toBe('manual');
      const route = routes[url];
      if (route === undefined) {
        throw new Error(`예상하지 못한 주소: ${url}`);
      }
      return route();
    },
  };
}

const pdfResponse = (headers: Record<string, string> = {}) => new Response(PDF, { status: 200, headers });

test('공인 주소의 PDF를 받고 파일 이름을 정리한다', async () => {
  const { fetch } = fakeFetch({ 'https://example.org/papers/x%20y.pdf': () => pdfResponse() });
  const got = await downloadPdf('https://example.org/papers/x%20y.pdf', { fetch, lookup: PUBLIC });
  expect(got.fileName).toBe('x y.pdf');
  expect(got.bytes).toEqual(PDF);
});

test('Content-Disposition의 파일 이름을 쓴다', async () => {
  const { fetch } = fakeFetch({
    'https://example.org/dl?id=1': () => pdfResponse({ 'content-disposition': 'attachment; filename="../../a b.pdf"' }),
  });
  expect((await downloadPdf('https://example.org/dl?id=1', { fetch, lookup: PUBLIC })).fileName).toBe('a b.pdf');
});

test('http, https가 아니면 거부한다', async () => {
  for (const url of ['file:///etc/passwd', 'ftp://example.org/a.pdf', 'javascript:alert(1)', 'not a url']) {
    await expect(downloadPdf(url, { lookup: PUBLIC })).rejects.toBeInstanceOf(DownloadError);
  }
});

test('DNS로 푼 주소가 사설이면 거부한다(이름은 공인처럼 보여도)', async () => {
  const { fetch, seen } = fakeFetch({});
  const lookup = async (host: string) => (host === 'evil.example' ? ['93.184.216.34', '10.0.0.5'] : ['93.184.216.34']);
  await expect(downloadPdf('https://evil.example/a.pdf', { fetch, lookup })).rejects.toThrow(
    '내부망 주소는 받지 않습니다: evil.example -> 10.0.0.5',
  );
  expect(seen).toEqual([]);
});

test('IP로 적은 루프백, localhost는 DNS 없이 거부한다', async () => {
  const lookup = async () => {
    throw new Error('부르면 안 된다');
  };
  await expect(downloadPdf('http://127.0.0.1:8780/api', { lookup })).rejects.toThrow('내부망');
  await expect(downloadPdf('http://[::1]/a.pdf', { lookup })).rejects.toThrow('내부망');
  await expect(downloadPdf('http://localhost/a.pdf', { lookup })).rejects.toThrow('내부망');
});

test('리다이렉트는 5회까지 따라가고 6회째는 거부한다', async () => {
  const hop = (n: number) => () => new Response(null, { status: 302, headers: { location: `/r${n + 1}` } });
  const routes: Record<string, () => Response> = {};
  for (let n = 0; n < 6; n++) {
    routes[`https://example.org/r${n}`] = hop(n);
  }
  routes['https://example.org/r5'] = () => pdfResponse();
  const ok = fakeFetch(routes);
  expect((await downloadPdf('https://example.org/r0', { fetch: ok.fetch, lookup: PUBLIC })).finalUrl).toBe('https://example.org/r5');
  expect(ok.seen.length).toBe(6);

  routes['https://example.org/r5'] = hop(5);
  routes['https://example.org/r6'] = () => pdfResponse();
  const tooMany = fakeFetch(routes);
  await expect(downloadPdf('https://example.org/r0', { fetch: tooMany.fetch, lookup: PUBLIC })).rejects.toThrow(
    '리다이렉트가 너무 많습니다',
  );
});

test('리다이렉트가 사설 주소로 가면 그 단계에서 다시 검사해 거부한다', async () => {
  const { fetch, seen } = fakeFetch({
    'https://example.org/a.pdf': () => new Response(null, { status: 301, headers: { location: 'http://192.168.1.1/a.pdf' } }),
  });
  await expect(downloadPdf('https://example.org/a.pdf', { fetch, lookup: PUBLIC })).rejects.toThrow('192.168.1.1');
  expect(seen).toEqual(['https://example.org/a.pdf']);
});

test('Content-Length가 상한을 넘으면 받지 않는다', async () => {
  const { fetch } = fakeFetch({ 'https://example.org/big.pdf': () => pdfResponse({ 'content-length': String(200 * 1024 * 1024) }) });
  await expect(downloadPdf('https://example.org/big.pdf', { fetch, lookup: PUBLIC })).rejects.toThrow('너무 큽니다');
});

test('Content-Length 없이 흘러 들어온 양이 상한을 넘으면 멈춘다', async () => {
  const chunk = new Uint8Array(400).fill(0x41);
  chunk.set(PDF.subarray(0, 4));
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      c.enqueue(chunk);
    },
  });
  const { fetch } = fakeFetch({ 'https://example.org/stream.pdf': () => new Response(body, { status: 200 }) });
  await expect(downloadPdf('https://example.org/stream.pdf', { fetch, lookup: PUBLIC, maxBytes: 1000 })).rejects.toThrow('너무 큽니다');
});

test('%PDF로 시작하지 않으면 거부한다', async () => {
  const { fetch } = fakeFetch({ 'https://example.org/page.pdf': () => new Response('<html>로그인</html>', { status: 200 }) });
  await expect(downloadPdf('https://example.org/page.pdf', { fetch, lookup: PUBLIC })).rejects.toThrow('PDF가 아닙니다');
});

test('오류 상태는 이유와 함께 거부한다', async () => {
  const { fetch } = fakeFetch({ 'https://example.org/x.pdf': () => new Response('no', { status: 403 }) });
  await expect(downloadPdf('https://example.org/x.pdf', { fetch, lookup: PUBLIC })).rejects.toThrow('403');
});

test('상한 시간 안에 오지 않으면 끊고 시간 초과로 알린다', async () => {
  const fetch: NonNullable<DownloadDeps['fetch']> = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });
  const started = Date.now();
  await expect(downloadPdf('https://example.org/slow.pdf', { fetch, lookup: PUBLIC, timeoutMs: 50 })).rejects.toThrow(
    '시간 안에 받지 못했습니다',
  );
  expect(Date.now() - started).toBeLessThan(2000);
});
