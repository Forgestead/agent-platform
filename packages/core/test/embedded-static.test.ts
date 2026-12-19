import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import { embeddedStatic, registerEmbeddedStatic, serveEmbedded } from '../src/http/embedded-static.ts';

/**
 * dev `test/embedded-static.test.ts` 의 「실행 파일에 넣은 화면」 묶음을 옮긴 것.
 * 처리기와 빌드 스크립트 시험(`createHandler`·`scripts/build.ts`)은 dev 에 남는다.
 */
const root = mkdtempSync(join(tmpdir(), 'agent-core-embedded-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => registerEmbeddedStatic(null));

/** 실행 파일 안의 파일 대신 임시 파일(이름에 빌드처럼 해시를 붙인다). */
function files(entries: Record<string, string>): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [name, content] of Object.entries(entries)) {
    const path = join(root, `${name.replaceAll('/', '_')}-x1y2.${name.split('.').pop()}`);
    writeFileSync(path, content);
    out.set(name, path);
  }
  return out;
}

describe('실행 파일에 넣은 화면', () => {
  test('주소의 이름으로 찾아 형식·캐시 머리글과 함께 내주고, 같은 ETag 면 304', async () => {
    const map = files({ 'home.html': '<html>홈</html>', 'vendor/highlight/hl.js': 'var x=1;' });
    const res = (await serveEmbedded(map, '/home.html', new Request('http://x/home.html')))!;
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toStartWith('text/html');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toBe('<html>홈</html>');
    const js = (await serveEmbedded(map, '/vendor/highlight/hl.js', new Request('http://x/')))!;
    expect(js.headers.get('content-type')).toStartWith('text/javascript');
    const etag = res.headers.get('etag')!;
    const again = (await serveEmbedded(map, '/home.html', new Request('http://x/home.html', { headers: { 'If-None-Match': etag } })))!;
    expect(again.status).toBe(304);
    const head = (await serveEmbedded(map, '/home.html', new Request('http://x/home.html', { method: 'HEAD' })))!;
    expect(await head.text()).toBe('');
  });

  test('ETag 는 이름이 아니라 실제 파일로 기억한다 — 같은 이름이 다른 내용이면 304 를 주지 않는다', async () => {
    const a = new Map([['home.html', join(root, 'a-home.html')]]);
    const b = new Map([['home.html', join(root, 'b-home.html')]]);
    writeFileSync(join(root, 'a-home.html'), '<html>A</html>');
    writeFileSync(join(root, 'b-home.html'), '<html>BB</html>');
    const etagA = (await serveEmbedded(a, '/home.html', new Request('http://x/')))!.headers.get('etag')!;
    const fromB = (await serveEmbedded(b, '/home.html', new Request('http://x/', { headers: { 'If-None-Match': etagA } })))!;
    expect(fromB.status).toBe(200);
    expect(await fromB.text()).toBe('<html>BB</html>');
  });

  test('목록에 없는 이름·바깥을 가리키는 표기는 없는 것으로 답한다', async () => {
    const map = files({ 'home.html': 'h' });
    for (const path of ['/nope.html', '/', '/../home.html'.replace('home', 'etc/passwd'), '/%2e%2e/secret', '/home.html%00', '/%E0%A4%A']) {
      expect(await serveEmbedded(map, path, new Request('http://x/')), path).toBeNull();
    }
    // 정규화하면 같은 이름이 되는 표기는 그 파일(목록 밖으로는 나갈 수 없다)
    expect((await serveEmbedded(map, '/a/../home.html', new Request('http://x/')))?.status).toBe(200);
  });

  test('등록한 목록을 돌려주고, null 로 지운다', () => {
    expect(embeddedStatic()).toBeNull();
    registerEmbeddedStatic({ 'home.html': join(root, 'x-home.html') });
    expect(embeddedStatic()?.get('home.html')).toBe(join(root, 'x-home.html'));
    registerEmbeddedStatic(null);
    expect(embeddedStatic()).toBeNull();
  });
});
