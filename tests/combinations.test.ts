import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { RECEIVE_PATH, type Received, RECEIVERS_PATH, type ReceiversView } from '@forgestead/contract/transfer.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import { loadDevHome } from '../apps/platform/phone/src/lib/dev.ts';
import type { Get, HomeView } from '../apps/platform/phone/src/lib/home.ts';
import { loadResearchHome } from '../apps/platform/phone/src/lib/research.ts';
import { loadVideoHome } from '../apps/platform/phone/src/lib/video.ts';
import type { SearchView } from '../apps/platform/server/src/api/search.ts';
import { RunningShell } from './support/shell.ts';

/**
 * 개발만, 연구만, 연구와 영상만 쓰는 사람이 있다. 고른 플랫폼의 코드만 있는 폴더에서 진짜 틀과 플랫폼을 띄워,
 * 없는 플랫폼에 기대는 곳이 없는지와 틀, 폰이 읽는 약속이 실제 응답과 맞는지 본다.
 */
const COMBINATIONS: readonly (readonly PlatformId[])[] = [['dev'], ['research'], ['video'], ['research', 'video']];

/** 폰이 플랫폼마다 읽는 고정된 주소. 폰은 홈에서 일부 실패를 삼키므로 하나씩 본다. */
const PHONE_READS: Readonly<Record<PlatformId, readonly string[]>> = {
  dev: [
    '/api/agent/overview',
    '/api/research',
    '/api/research/options',
    '/api/workspaces',
    '/api/notifications',
    '/api/routines',
    '/api/issues-projects',
    '/api/usage',
  ],
  research: ['/api/projects', '/api/jobs/active'],
  video: ['/api/projects', '/api/jobs?limit=30', '/api/youtube'],
};
const PHONE_HOME: Readonly<Record<PlatformId, (get: Get) => Promise<HomeView>>> = {
  dev: loadDevHome,
  research: loadResearchHome,
  video: loadVideoHome,
};

let shell: RunningShell | null = null;
afterEach(async () => {
  await shell?.stop();
  shell = null;
}, 60_000);

async function checkPlatform(running: RunningShell, id: PlatformId): Promise<void> {
  const row = (await running.rows()).get(id);
  expect(row).toMatchObject({ state: 'running', problem: null });
  expect(row!.status).not.toBeNull();
  expect((await running.manifest(id)).id).toBe(id);
  // 화면의 검색이 진짜 플랫폼까지 갔다 온다
  const { platforms } = await running.json<SearchView>(`/api/search?q=${encodeURIComponent('없는 기록')}`);
  expect(platforms.find((p) => p.id === id)).toEqual({ id, state: 'ok', hits: [], total: 0 });
  await Promise.all(PHONE_READS[id].map((path) => running.json(`/${id}${path}`)));
  const home = await PHONE_HOME[id]((path) => running.json(`/${id}${path}`));
  expect(home).toEqual({ todo: [], live: [], recent: [] });
}

describe('고른 플랫폼만 있어도 돈다', () => {
  test.each(COMBINATIONS.map((ids) => [ids.join(', '), ids] as const))(
    '%s',
    async (_name, ids) => {
      shell = await RunningShell.start(ids);
      await shell.ready(ids);
      const rows = await shell.rows();
      for (const { id } of PLATFORMS.filter((p) => !ids.includes(p.id))) {
        expect(rows.get(id)?.state).toBe('missing');
      }
      for (const id of ids) {
        await checkPlatform(shell, id);
      }
    },
    90_000,
  );
});

test('보내기: 받을 플랫폼이 켜져 있을 때만 받을 곳이 있고, 보낸 것이 영상 프로젝트가 된다', async () => {
  shell = await RunningShell.start(['research', 'video']);
  await shell.ready(['research', 'video']);
  const of = async (kind: string) => (await shell!.json<ReceiversView>(`${RECEIVERS_PATH}?kind=${kind}`)).receivers.map((r) => r.id);
  expect(await of('issue')).toEqual([]);
  expect(await of('video')).toEqual(['video']);

  const form = new FormData();
  form.set('data', JSON.stringify({ kind: 'video', title: '연구 결과', body: '내용', place: null, from: '연구 「캐시」' }));
  const res = await fetch(`${shell.url}/video${RECEIVE_PATH}`, { method: 'POST', body: form, headers: { Origin: shell.url } });
  expect((await res.json()) as Received).toMatchObject({ ok: true });
  expect(await shell.json<unknown[]>('/video/api/projects')).toMatchObject([{ name: '연구 결과' }]);

  expect(await shell.setEnabled('video', false)).toBe(200);
  expect(await of('video')).toEqual([]);
}, 90_000);

test('모두 켠 뒤 하나를 꺼도 나머지는 그대로다', async () => {
  const ids = PLATFORMS.map((p) => p.id);
  shell = await RunningShell.start(ids);
  await shell.ready(ids);
  for (const id of ids) {
    expect(await shell.setEnabled(id, false)).toBe(200);
    expect((await shell.rows()).get(id)?.state).toBe('stopped');
    for (const other of ids.filter((x) => x !== id)) {
      await checkPlatform(shell, other);
    }
    expect(await shell.setEnabled(id, true)).toBe(200);
    await shell.ready(ids);
  }
}, 180_000);
