import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { type Listener, listen } from '@forgestead/agent-core/http/listen.ts';

import { MATERIAL_MAX_BYTES, REQUEST_BODY_MAX_BYTES } from '../src/upload/check.ts';

/**
 * 실제 서버(core `listen`, Bun)로 본문 상한을 잰다. `main.ts` 처럼 `maxRequestBodySize` 로 본문 상한을 넘긴다
 * (core 0.2.0). 큰 버퍼를 만들어 2~4초 걸린다.
 */
let server: Listener;

beforeAll(() => {
  server = listen(0, undefined, { maxRequestBodySize: REQUEST_BODY_MAX_BYTES });
  server.serve(async (req) => {
    const file = (await req.formData()).get('file');
    return new Response(file instanceof Blob ? String(file.size) : 'none');
  });
});

afterAll(() => {
  server.server.stop(true);
});

describe('요청 본문 상한(실제 서버)', () => {
  test('자료 최대 크기의 파일 하나는 받는다', async () => {
    const form = new FormData();
    form.append('file', new File([new Uint8Array(MATERIAL_MAX_BYTES)], `${'가'.repeat(255)}.pdf`, { type: 'application/pdf' }));
    const res = await fetch(`http://127.0.0.1:${server.port}/`, { method: 'POST', body: form });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(String(MATERIAL_MAX_BYTES));
  }, 30_000);

  test('본문 상한을 넘으면 처리기에 오기 전에 413', async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/`, { method: 'POST', body: new Uint8Array(REQUEST_BODY_MAX_BYTES + 1) });
    expect(res.status).toBe(413);
  }, 30_000);
});
