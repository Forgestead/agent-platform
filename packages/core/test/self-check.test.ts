import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'bun:test';

import { selfCheck } from '../src/boot/self-check.ts';
import { listen } from '../src/http/listen.ts';
import { startFileLog, stopFileLog } from '../src/log.ts';

test('상태 API 와 첫 화면이 답하고 로그 파일이 있어야 통과한다', async () => {
  const home = mkdtempSync(join(tmpdir(), 'self-check-'));
  let page = '<div id="root"></div>';
  const listener = listen(0, async (req) => (new URL(req.url).pathname === '/' ? new Response(page) : Response.json({ version: '1.0.0' })));
  try {
    expect(await selfCheck(listener.port)).toBe(false);
    startFileLog(home);
    expect(await selfCheck(listener.port)).toBe(true);
    page = '화면 없음';
    expect(await selfCheck(listener.port)).toBe(false);
  } finally {
    stopFileLog();
    await listener.server.stop(true);
    rmSync(home, { recursive: true, force: true });
  }
});
