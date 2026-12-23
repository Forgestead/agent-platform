import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { testHub } from './support/hub.ts';

const get = (path: string): Request => new Request(`http://hub.test${path}`);

describe('웹앱 파일', () => {
  let dir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hub-app-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('빌드가 없으면 503 으로 할 일을 알린다', async () => {
    const res = await testHub({ appDir: dir }).device(get('/'));
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('bun run start');
  });

  test('화면과 매니페스트를 보안 머리글과 함께 주고, 없는 파일은 404', async () => {
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>앱</title>');
    writeFileSync(join(dir, 'manifest.webmanifest'), '{}');
    const hub = testHub({ appDir: dir });
    const page = await hub.device(get('/'));
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect((await hub.device(get('/manifest.webmanifest'))).headers.get('content-type')).toBe('application/manifest+json');
    expect((await hub.device(get('/nope.js'))).status).toBe(404);
    expect((await hub.device(get('/..%2f..%2fetc/passwd'))).status).toBe(404);
    expect((await hub.device(new Request('http://hub.test/', { method: 'POST' }))).status).toBe(404);
  });
});
