import { afterEach, describe, expect, test } from 'bun:test';

import { SettingsStore } from '../src/settings.ts';
import { rig, type RigOptions } from './support/rig.ts';

const open: ReturnType<typeof rig>[] = [];
const make = (o?: RigOptions) => {
  const r = rig(o);
  open.push(r);
  return r;
};
afterEach(async () => {
  await Promise.all(open.splice(0).map((r) => r.close()));
});

describe('켜고 끄기', () => {
  test('틀을 켜면 설치된 것이 함께 켜지고, 끄면 꺼진 채로 있다', async () => {
    const r = make();
    await r.supervisor.open();
    await r.until('dev', 'running');
    expect(r.supervisor.view('dev')).toMatchObject({ version: '1.2.3', external: false, enabled: true, error: null });
    expect(r.supervisor.view('research').state).toBe('missing');
    expect((await r.supervisor.stop('dev')).state).toBe('stopped');
    await Bun.sleep(150);
    expect(r.supervisor.view('dev')).toMatchObject({ state: 'stopped', port: null });
  });

  test('활성화하면 켜고, 비활성화하면 끈다. 틀을 다시 켜도 그대로다', async () => {
    const r = make();
    expect(await r.supervisor.setEnabled('dev', true)).toMatchObject({ state: 'running', enabled: true });
    expect(await r.supervisor.setEnabled('dev', false)).toMatchObject({ state: 'stopped', enabled: false });
    await r.supervisor.open();
    expect(r.supervisor.view('dev')).toMatchObject({ state: 'stopped', enabled: false });
    await r.settings.flush();
    expect(new SettingsStore(r.home).get().manual).toEqual(['dev']);
  });

  test('따로 띄운 것은 이어받고, 틀을 꺼도 두고, 끄기를 누르면 끈다', async () => {
    const r = make({ installed: [] });
    r.spawnOutside('dev');
    await r.supervisor.open();
    await r.until('dev', 'running');
    expect(r.supervisor.view('dev').external).toBe(true);
    expect((await r.supervisor.stop('dev')).state).toBe('stopped');
    r.spawnOutside('dev');
    await r.until('dev', 'running');
    const { port } = r.supervisor.view('dev');
    await r.supervisor.close();
    expect((await fetch(`http://127.0.0.1:${port}/x`)).status).toBe(200);
  });
});

describe('저절로 꺼졌을 때', () => {
  test('화면의 재시작은 다시 띄우고, 화면의 끄기는 그대로 둔다', async () => {
    const r = make();
    await r.supervisor.start('dev');
    const before = r.supervisor.view('dev').port;
    await r.post('/dev/api/system/restart');
    await r.until('dev', 'starting');
    await r.until('dev', 'running');
    expect(r.supervisor.view('dev').port).not.toBe(before);
    await r.post('/dev/api/system/shutdown');
    await r.until('dev', 'stopped');
    expect(r.supervisor.view('dev').enabled).toBe(true);
  });

  test('갑자기 죽으면 다시 띄우다가, 거듭 죽으면 멈춘다', async () => {
    const r = make();
    await r.supervisor.start('dev');
    for (let i = 0; i < 2; i += 1) {
      await r.post('/dev/crash');
      await r.until('dev', 'starting');
      await r.until('dev', 'running');
    }
    await r.post('/dev/crash');
    await r.until('dev', 'failed');
    expect(r.supervisor.view('dev').error).toContain('반복해서 종료되어');
    expect((await r.supervisor.start('dev')).state).toBe('running');
  });

  test('켜지 못하면 다시 해 보지 않고 까닭을 보인다', async () => {
    const r = make({ env: { MODE: 'broken' } });
    const v = await r.supervisor.start('dev');
    expect(v).toMatchObject({ state: 'failed', output: ['설정 오류: 포트가 잘못되었습니다'] });
    expect(v.error).toContain('종료 코드 3');
    await Bun.sleep(150);
    expect(r.supervisor.view('dev').state).toBe('failed');
  });
});
