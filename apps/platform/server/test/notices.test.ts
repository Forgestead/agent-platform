import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Manifest } from '@forgestead/contract/manifest.ts';
import type { Status } from '@forgestead/contract/status.ts';
import { afterEach, expect, test } from 'bun:test';

import { Notices } from '../src/notices.ts';
import { rig, type RigOptions } from './support/rig.ts';

const open: { close: () => Promise<void> | void }[] = [];
afterEach(async () => {
  for (const x of open.splice(0)) {
    await x.close();
  }
});
const make = (o?: RigOptions) => {
  const r = rig(o);
  open.push(r);
  return r;
};
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'notices-'));
  open.push({ close: () => rmSync(dir, { recursive: true, force: true }) });
  return dir;
};
const accent = { dark: '#111111', light: '#222222' };
const manifest = { icon: 'M1 1', accent } as Manifest;
const status = (at: string): Status => ({
  contract: 1,
  health: { state: 'ok', message: null },
  turns: [],
  jobs: [],
  notices: [{ id: 'j1', title: '분석 완료', href: '/research/', at, level: 'ok', push: null }],
});
const rows = (r: ReturnType<typeof rig>): string[] => r.notices.of('dev').map((n) => `${n.level} ${n.title}`);

test('틀이 남긴 것과 플랫폼이 알려 준 것을 새것부터 섞고, 다시 켜도 남는다', async () => {
  const dir = folder();
  const first = new Notices(dir);
  first.remember('research', manifest, status('2020-01-01T00:00:00.000Z'));
  first.add('research', 'info', '비활성화됨');
  await first.flush();
  const again = new Notices(dir);
  expect(again.of('research').map((n) => n.title)).toEqual(['연구 플랫폼 비활성화됨', '분석 완료']);
  expect(again.seen('research')).toMatchObject({ icon: 'M1 1', accent });
  expect(again.of('video')).toEqual([]);
});

test('플랫폼마다 60개까지만 둔다', () => {
  const n = new Notices(folder());
  Array.from({ length: 70 }, (_, i) => n.add('dev', 'info', String(i)));
  n.add('video', 'info', '활성화됨');
  expect(n.of('dev')).toHaveLength(60);
  expect(n.of('dev').some((x) => x.title.endsWith(' 69'))).toBe(true);
  expect(n.of('video')).toHaveLength(1);
});

test('파일이 깨졌거나 형식이 다르면 새로 시작한다', () => {
  for (const text of ['{', '[]', '{"events":{"dev":1},"seen":{}}']) {
    const dir = folder();
    writeFileSync(join(dir, 'notices.json'), text);
    const n = new Notices(dir);
    n.add('dev', 'ok', '활성화됨');
    expect(n.of('dev')).toHaveLength(1);
  }
});

test('활성화와 비활성화는 남기고, 이미 그 상태면 남기지 않는다. 틀을 켜고 끄는 것도 남기지 않는다', async () => {
  const r = make();
  await r.supervisor.open();
  await r.until('dev', 'running');
  await r.supervisor.setEnabled('dev', true);
  expect(rows(r)).toEqual([]);
  await r.supervisor.setEnabled('dev', false);
  expect(rows(r)).toEqual(['info 개발 플랫폼 비활성화됨']);
  await r.supervisor.setEnabled('dev', false);
  await r.supervisor.setEnabled('dev', true);
  expect(rows(r)).toHaveLength(2);
  expect(rows(r)).toContain('ok 개발 플랫폼 활성화됨');
  await r.supervisor.close();
  expect(rows(r)).toHaveLength(2);
});

test('자기 화면에서 끄면 종료됨, 죽으면 경고, 거듭 죽으면 실행 실패를 남긴다', async () => {
  const r = make();
  await r.supervisor.start('dev');
  await r.post('/dev/api/system/shutdown');
  await r.until('dev', 'stopped');
  expect(rows(r)).toEqual(['info 개발 플랫폼 종료됨']);
  await r.supervisor.start('dev');
  for (let i = 0; i < 2; i += 1) {
    await r.post('/dev/crash');
    await r.until('dev', 'starting');
    await r.until('dev', 'running');
  }
  await r.post('/dev/crash');
  await r.until('dev', 'failed');
  expect(rows(r).filter((t) => t.startsWith('warn'))).toHaveLength(2);
  expect(rows(r).filter((t) => t.startsWith('error 개발 플랫폼 실행 실패: 반복해서'))).toHaveLength(1);
});

test('켜지 못하면 활성화됨 대신 실행 실패만 남긴다', async () => {
  const r = make({ env: { MODE: 'broken' } });
  await r.supervisor.setEnabled('dev', true);
  expect(rows(r)).toEqual([expect.stringContaining('error 개발 플랫폼 실행 실패')]);
});
