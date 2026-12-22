import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { EXIT_DELAY_MS, EXIT_RESTART, systemControlRoutes } from '../src/http/system-control.ts';

function setup(supervised: boolean, busy = 0) {
  const exits: number[] = [];
  const app = new Hono();
  systemControlRoutes(app, { supervised, busy: () => busy, exit: (code) => void exits.push(code) });
  const post = async (path: string) => (await (await app.request(path, { method: 'POST' })).json()) as { ok: boolean; result: string };
  return { exits, post };
}

describe('재시작과 종료(dev system-routes 와 같은 글)', () => {
  test('감시자가 없으면 재시작을 거부하고 종료는 받는다', async () => {
    const s = setup(false);
    expect((await s.post('/api/system/restart?force=true')).ok).toBe(false);
    expect(await s.post('/api/system/shutdown')).toEqual({ ok: true, result: '종료합니다.' });
    await Bun.sleep(EXIT_DELAY_MS + 100);
    expect(s.exits).toEqual([0]);
  });

  test('도는 작업이 있으면 거부하고, force 면 응답 뒤에 코드 10 으로 끝낸다', async () => {
    const s = setup(true, 2);
    expect(await s.post('/api/system/restart')).toEqual({ ok: false, result: '작업 중인 세션이 2건 있습니다. 끝난 뒤 다시 시도하세요.' });
    expect((await s.post('/api/system/restart?force=true')).ok).toBe(true);
    expect(s.exits).toEqual([]);
    await Bun.sleep(EXIT_DELAY_MS + 100);
    expect(s.exits).toEqual([EXIT_RESTART]);
  });

  test('여러 번 눌러도 처음 요청한 코드로 한 번만 끝낸다', async () => {
    const s = setup(true);
    await s.post('/api/system/restart');
    expect(await s.post('/api/system/shutdown')).toEqual({ ok: true, result: '이미 종료 중입니다.' });
    await Bun.sleep(EXIT_DELAY_MS + 100);
    expect(s.exits).toEqual([EXIT_RESTART]);
  });
});
