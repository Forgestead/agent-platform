import { rmSync } from 'node:fs';

import { afterEach, describe, expect, test } from 'bun:test';

import { parseScreen, screenPath } from '../src/api/screens.ts';
import type { SystemStatus } from '../src/api/types.ts';
import { BRIEF_MAX_BYTES, MATERIAL_MAX_BYTES } from '../src/upload/check.ts';
import { type Harness, harness } from './support/harness.ts';
import { BASE, client, staticDir } from './support/http.ts';

let h: Harness;
let root: string | null = null;

afterEach(async () => {
  await h.close();
  if (root !== null) {
    rmSync(root, { recursive: true, force: true });
    root = null;
  }
});

describe('화면 주소', () => {
  test('보드와 프로젝트 화면 넷', () => {
    h = harness();
    expect(parseScreen('/')).toEqual({ screen: 'board' });
    expect(parseScreen('/projects/3/plan')).toEqual({ screen: 'plan', projectId: 3 });
    expect(parseScreen('/projects/3/scenes/')).toEqual({ screen: 'scenes', projectId: 3 });
    expect(parseScreen('/projects/3/finish')).toEqual({ screen: 'finish', projectId: 3 });
    expect(parseScreen('/settings')).toEqual({ screen: 'settings' });
    expect(screenPath({ screen: 'settings' })).toBe('/settings');
    expect(parseScreen('/channel/')).toEqual({ screen: 'channel' });
    expect(screenPath({ screen: 'channel' })).toBe('/channel');
    expect(parseScreen('/projects/3/nope')).toBeNull();
    expect(parseScreen('/projects/x/plan')).toBeNull();
    expect(screenPath({ screen: 'materials', projectId: 7 })).toBe('/projects/7/materials');
  });

  test('화면 주소는 화면 앱 첫 문서, 그 밖은 정적 파일, 없으면 404', async () => {
    h = harness();
    root = staticDir();
    const c = client(h, root);
    for (const path of [
      '/',
      '/projects/1/materials',
      '/projects/1/plan',
      '/projects/1/script',
      '/projects/1/scenes',
      '/projects/1/finish',
      '/projects/1/topics',
      '/projects/1/lecture',
      '/projects/1/upload',
      '/channel',
      '/settings',
    ]) {
      const res = await c.get(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('id="root"');
    }
    expect((await c.get('/app/main.js')).status).toBe(200);
    expect((await c.get('/nothing.js')).status).toBe(404);
    expect((await c.get('/api/nothing')).status).toBe(404);
  });

  test('화면 빌드가 없으면 빌드 안내(503)', async () => {
    h = harness();
    const res = await client(h, null).get('/');
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('bun run build');
  });
});

describe('접근 보호(core)', () => {
  test('다른 Origin 의 상태 변경과 허용되지 않은 Host 는 403', async () => {
    h = harness();
    const c = client(h);
    const evil = await c.handler(
      new Request(`${BASE}/api/projects`, {
        method: 'POST',
        headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'x' }),
      }),
    );
    expect(evil.status).toBe(403);
    expect((await c.get('/api/projects', { Host: 'evil.example' })).status).toBe(403);
    expect(h.projects.list()).toHaveLength(0);
  });
});

describe('상태와 오류', () => {
  test('상태 API: 버전, 모델, 줄, 올리기 상한', async () => {
    h = harness({ env: { VIDEO_AGENT_MODEL: 'haiku' } });
    const body = (await (await client(h).get('/api/system/status')).json()) as SystemStatus;
    expect(body.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(body.model).toBe('haiku');
    expect(body.queue).toEqual({ running: null, queued: 0, pausedUntil: null, pauseReason: null });
    // 화면 안내와 미리 막기는 검사 함수와 같은 상수를 쓴다
    expect(body.limits).toEqual({ materialMaxBytes: MATERIAL_MAX_BYTES, briefMaxBytes: BRIEF_MAX_BYTES });
    expect(body.limits.materialMaxBytes).toBe(200 * 1024 * 1024);
  });

  test('잘못된 본문 400, 없는 것 404, 상태 전이 거부 409', async () => {
    h = harness();
    const c = client(h);
    const bad = await c.json('POST', '/api/projects', { title: 'x' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ ok: false, result: expect.stringContaining('name') });
    expect((await c.get('/api/projects/99')).status).toBe(404);
    expect((await c.get('/api/projects/abc')).status).toBe(400);
    const p = h.projects.create('전이');
    const run = await c.json('POST', `/api/projects/${p.id}/stages/plan/run`);
    expect(run.status).toBe(409);
    expect(((await run.json()) as { result: string }).result).toContain('자료');
    expect((await c.json('POST', `/api/projects/${p.id}/stages/draft/run`)).status).toBe(400);
  });
});
