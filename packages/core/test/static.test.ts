import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { resolveInside, serveStatic } from '../src/http/static.ts';

/**
 * dev `test/app.test.ts` 의 정적 파일 시험을 옮긴 것. dev 는 처리기(`createHandler`)를 거쳐 보지만, 여기서는
 * `serveStatic` 을 바로 부른다 — 찾지 못하면 null(처리기가 404 로 답한다).
 */
const root = mkdtempSync(join(tmpdir(), 'agent-core-static-'));
const staticDir = join(root, 'static');
mkdirSync(join(staticDir, 'vendor'), { recursive: true });
writeFileSync(join(staticDir, 'legacy.html'), '<!doctype html><title>홈</title>', 'utf8');
writeFileSync(join(staticDir, 'vendor', 'lib.js'), 'export {};', 'utf8');
writeFileSync(join(root, 'secret.txt'), 'outside', 'utf8');
afterAll(() => rmSync(root, { recursive: true, force: true }));

const BASE = 'http://127.0.0.1:8777';

function call(method: string, path: string, headers: Record<string, string> = {}): Promise<Response | null> {
  const req = new Request(BASE + path, { method, headers });
  return serveStatic(staticDir, new URL(req.url).pathname, req);
}

describe('정적 파일', () => {
  test('정적 파일은 no-cache 로 주고, 바뀌지 않았으면 304', async () => {
    const res = (await call('GET', '/legacy.html'))!;
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/html');
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
    expect(await res.text()).toContain('<title>홈</title>');

    const etag = res.headers.get('ETag') ?? '';
    expect(etag).not.toBe('');
    const again = (await call('GET', '/legacy.html', { 'If-None-Match': etag }))!;
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
  });

  test('하위 폴더의 파일과 HEAD', async () => {
    expect((await call('GET', '/vendor/lib.js'))?.status).toBe(200);
    const head = (await call('HEAD', '/legacy.html'))!;
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  test('폴더 밖은 찾지 못한 것으로 답한다', async () => {
    // Request 가 정규화하지 않게 경로를 그대로 넘긴다
    for (const path of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/vendor/../../secret.txt', '/%00']) {
      expect(await serveStatic(staticDir, path, new Request(BASE + '/')), path).toBeNull();
      expect(await call('GET', path), path).toBeNull();
    }
    expect(resolveInside(staticDir, '/../secret.txt')).toBeNull();
    expect(resolveInside(staticDir, '/..\\secret.txt')?.startsWith(staticDir) ?? true).toBe(true);
    expect(resolveInside(staticDir, '/%E0%A4%A')).toBeNull();
    expect(resolveInside(staticDir, '/')).toBeNull();
  });

  test('없는 파일·폴더는 찾지 못한 것으로 답한다', async () => {
    expect(await call('GET', '/nope.html')).toBeNull();
    expect(await call('GET', '/vendor')).toBeNull();
  });

  test('폴더 안의 링크가 바깥을 가리키면 내주지 않는다', async () => {
    try {
      symlinkSync(join(root, 'secret.txt'), join(staticDir, 'link.txt'));
      symlinkSync(join(staticDir, 'legacy.html'), join(staticDir, 'alias.html'));
    } catch {
      return; // 링크를 만들 권한이 없는 환경(Windows 기본 설정)에서는 확인할 수 없다
    }
    expect(await call('GET', '/link.txt')).toBeNull();
    // 폴더 안을 가리키는 링크는 그대로 내준다
    expect((await call('GET', '/alias.html'))?.status).toBe(200);
  });
});
