import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXIT_DELAY_MS, EXIT_RESTART } from '@forgestead/agent-core/http/system-control.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { MaintainTurnView } from '../src/api/maintain.ts';
import type { SystemStatus } from '../src/api/types.ts';
import { SERVER_PACKAGE } from '../src/app-info.ts';
import { ENV_KEYS, loadConfig, RUN_MODE_KEY } from '../src/config/config.ts';
import { type Harness, harness, type HarnessOptions } from './support/harness.ts';
import { type Client, client } from './support/http.ts';

/** 「플랫폼 관리」 창과 재시작. 세션과 저장소의 규칙은 core 시험이 본다. 여기서는 이 제품의 조립을 본다. */
const open: Harness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) {
    await h.close();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function app(options: HarnessOptions = {}, exit?: (code: number) => void): { readonly h: Harness; readonly http: Client } {
  const h = harness(options);
  open.push(h);
  return { h, http: client(h, null, exit) };
}

/** 이 제품의 소스 저장소처럼 보이는 폴더. */
function sourceRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'va-source-'));
  dirs.push(dir);
  mkdirSync(join(dir, '.git'));
  mkdirSync(join(dir, 'server', 'src'), { recursive: true });
  writeFileSync(join(dir, 'server', 'src', 'main.ts'), '');
  writeFileSync(join(dir, 'server', 'package.json'), JSON.stringify({ name: SERVER_PACKAGE }));
  return dir;
}

describe('플랫폼 관리', () => {
  test('소스 저장소가 없으면 꺼져 있다', async () => {
    const { http } = app();
    expect(await (await http.get('/api/maintain')).json()).toMatchObject({ enabled: false });
    expect((await http.json('POST', '/api/maintain', { question: '고쳐 줘' })).status).toBe(409);
  });

  test('요청을 저장소에서 처리하고, 작업 줄과 따로 돈다', async () => {
    const repo = sourceRepo();
    let cwd = '';
    let release = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const { h, http } = app({
      env: { [ENV_KEYS.maintainRepoDir]: repo },
      respond: async (request) => {
        cwd = request.cwd;
        await gate;
        return { text: '고쳤습니다.' };
      },
    });
    const res = await http.json('POST', '/api/maintain', { question: '고쳐 줘' });
    expect(res.status).toBe(202);
    const turn = (await res.json()) as MaintainTurnView;
    expect(h.busy()).toBe(1);
    release();
    await h.maintain.idle();
    expect(h.busy()).toBe(0);
    expect(cwd).toBe(repo);
    expect(await (await http.get(`/api/maintain/threads/${turn.threadId}`)).json()).toMatchObject({
      turns: [{ state: 'DONE', answer: '고쳤습니다.' }],
    });
    expect(await (await http.get('/api/jobs?active=1')).json()).toEqual([]);
    expect(await (await http.get('/api/maintain/status')).json()).toMatchObject({ enabled: true, restart: 'none' });
  });
});

describe('재시작', () => {
  test('감시자가 있을 때만 받고, 종료 코드 10 으로 끝낸다', async () => {
    expect(await (await app().http.json('POST', '/api/system/restart')).json()).toMatchObject({ ok: false });
    const exits: number[] = [];
    const { http } = app({ env: { [RUN_MODE_KEY]: 'systemd' } }, (code) => void exits.push(code));
    expect(await (await http.json('POST', '/api/system/restart')).json()).toMatchObject({ ok: true });
    await Bun.sleep(EXIT_DELAY_MS + 100);
    expect(exits).toEqual([EXIT_RESTART]);
  });

  test('실행 방식은 OS 환경변수로만 정한다(.env 에 적어도 켜지지 않는다)', () => {
    expect(loadConfig({ [RUN_MODE_KEY]: 'systemd' }, new Map(), '/x').runMode).toBe('systemd');
    expect(loadConfig({}, new Map([[RUN_MODE_KEY, 'systemd']]), '/x').runMode).toBe('direct');
  });

  test('상태에 띄운 시각을 싣는다(화면이 새 프로세스를 알아본다)', async () => {
    const status = (await (await app().http.get('/api/system/status')).json()) as SystemStatus;
    expect(status.startedAt).toBeGreaterThan(0);
  });
});
