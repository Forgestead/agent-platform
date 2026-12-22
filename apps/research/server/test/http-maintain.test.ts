import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXIT_DELAY_MS, EXIT_RESTART } from '@forgestead/agent-core/http/system-control.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { MaintainOverview, MaintainStatus, MaintainThread, MaintainTurnView } from '../src/api/maintain.ts';
import type { SystemView } from '../src/api/views.ts';
import { SERVER_PACKAGE } from '../src/app-info.ts';
import { loadConfig, RUN_MODE_KEY } from '../src/config/config.ts';
import { type HttpRig, httpRig } from './support/http.ts';

/** 「플랫폼 관리」 창과 재시작. 세션과 저장소의 규칙은 core 시험이 본다. 여기서는 이 제품의 조립을 본다. */
let rig: HttpRig | null = null;
const dirs: string[] = [];
afterEach(async () => {
  await rig?.close();
  rig = null;
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 이 제품의 소스 저장소처럼 보이는 폴더. */
function sourceRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ra-source-'));
  dirs.push(dir);
  mkdirSync(join(dir, '.git'));
  mkdirSync(join(dir, 'server', 'src'), { recursive: true });
  writeFileSync(join(dir, 'server', 'src', 'main.ts'), '');
  writeFileSync(join(dir, 'server', 'package.json'), JSON.stringify({ name: SERVER_PACKAGE }));
  return dir;
}

describe('플랫폼 관리', () => {
  test('소스 저장소가 없으면 꺼져 있다', async () => {
    rig = httpRig();
    expect(await rig.json<MaintainOverview>('GET', '/api/maintain')).toMatchObject({ enabled: false });
    await rig.json('POST', '/api/maintain', { question: '고쳐 줘' }, 409);
  });

  test('요청을 저장소에서 처리하고, 작업 줄과 따로 돈다', async () => {
    const repo = sourceRepo();
    rig = httpRig({ config: { maintainRepoDir: repo } });
    let cwd = '';
    let release = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    rig.respond(async (request) => {
      cwd = request.cwd;
      await gate;
      return { text: '고쳤습니다.' };
    });
    const turn = await rig.json<MaintainTurnView>('POST', '/api/maintain', { question: '고쳐 줘' }, 202);
    expect(rig.s.busy()).toBe(1);
    release();
    await rig.s.maintain.idle();
    expect(rig.s.busy()).toBe(0);
    expect(cwd).toBe(repo);
    const thread = await rig.json<MaintainThread>('GET', `/api/maintain/threads/${turn.threadId}`);
    expect(thread.turns[0]).toMatchObject({ state: 'DONE', answer: '고쳤습니다.' });
    expect(await rig.json('GET', '/api/jobs/active')).toMatchObject({ jobs: [] });
    expect(await rig.json<MaintainStatus>('GET', '/api/maintain/status')).toMatchObject({ enabled: true, restart: 'none' });
  });
});

describe('재시작', () => {
  test('감시자가 있을 때만 받고, 종료 코드 10 으로 끝낸다', async () => {
    rig = httpRig();
    expect(await rig.json('POST', '/api/system/restart')).toMatchObject({ ok: false });
    await rig.close();
    const exits: number[] = [];
    rig = httpRig({ config: { runMode: 'systemd' }, exit: (code) => void exits.push(code) });
    expect(await rig.json('POST', '/api/system/restart')).toMatchObject({ ok: true });
    await Bun.sleep(EXIT_DELAY_MS + 100);
    expect(exits).toEqual([EXIT_RESTART]);
  });

  test('실행 방식은 OS 환경변수로만 정한다(.env 에 적어도 켜지지 않는다)', () => {
    expect(loadConfig({ [RUN_MODE_KEY]: 'systemd' }, new Map(), '/x', null).runMode).toBe('systemd');
    expect(loadConfig({}, new Map([[RUN_MODE_KEY, 'systemd']]), '/x', null).runMode).toBe('direct');
  });

  test('상태에 띄운 시각을 싣는다(화면이 새 프로세스를 알아본다)', async () => {
    rig = httpRig();
    expect((await rig.json<SystemView>('GET', '/api/system/status')).startedAt).toBeGreaterThan(0);
  });
});
