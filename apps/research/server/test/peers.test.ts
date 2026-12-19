import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listen, type Listener } from '@forgestead/agent-core/http/listen.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { defaultRunDir } from '@forgestead/agent-core/platform/peers.ts';
import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import { APP_VERSION } from '../src/app-info.ts';
import { loadConfig } from '../src/config/config.ts';
import { researchSelf } from '../src/config/peers.ts';
import { BASE, type HttpRig, httpRig, PORT } from './support/http.ts';

/**
 * 떠 있는 플랫폼 찾기의 research 쪽: 설정 키(`FORGESTEAD_*`), 라우트(`GET /api/platforms`, `/api/platforms/self`),
 * 실제 기동(main.ts)의 알림 파일 쓰기와 지우기. 알림 폴더는 늘 임시 폴더다. 실제 `~/.forgestead` 에 쓰지 않는다.
 * 찾는 규칙 자체(pid, 자기 소개 확인, 파일 검사)는 core 의 시험이 본다.
 */

const root = mkdtempSync(join(tmpdir(), 'ra-peers-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let seq = 0;
/** 알림 폴더. core 규칙대로 0700 으로 만든다(umask 가 002 인 곳에서도 폴더 확인에 걸리지 않게). */
function runDir(): string {
  const dir = join(root, `run-${++seq}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

describe('설정 키(FORGESTEAD_RUN_DIR, FORGESTEAD_PEERS)', () => {
  test('비우면 켜져 있고 알림 폴더는 ~/.forgestead/run', () => {
    expect(loadConfig({}, new Map(), root, null).peers).toEqual({ runDir: defaultRunDir(), enabled: true });
    // .env 틀처럼 키만 두고 값을 비운 것도 같다
    const blank = new Map([
      ['FORGESTEAD_RUN_DIR', ''],
      ['FORGESTEAD_PEERS', ''],
    ]);
    expect(loadConfig({}, blank, root, null).peers).toEqual({ runDir: defaultRunDir(), enabled: true });
  });

  test('FORGESTEAD_PEERS=off 면 끈다. OS 환경이 .env 보다 먼저다', () => {
    expect(loadConfig({}, new Map([['FORGESTEAD_PEERS', 'off']]), root, null).peers.enabled).toBe(false);
    expect(loadConfig({ FORGESTEAD_PEERS: 'OFF ' }, new Map(), root, null).peers.enabled).toBe(false);
    expect(loadConfig({ FORGESTEAD_PEERS: 'on' }, new Map([['FORGESTEAD_PEERS', 'off']]), root, null).peers.enabled).toBe(true);
  });

  test('FORGESTEAD_RUN_DIR 는 절대 경로만 받는다(상대 경로는 기본 폴더)', () => {
    const dir = join(root, 'shared-run');
    expect(loadConfig({}, new Map([['FORGESTEAD_RUN_DIR', dir]]), root, null).peers.runDir).toBe(dir);
    expect(loadConfig({ FORGESTEAD_RUN_DIR: 'run' }, new Map(), root, null).peers.runDir).toBe(defaultRunDir());
  });

  test('자기 소개는 research, 이 판의 버전, 실제로 연 포트', () => {
    expect(researchSelf(APP_VERSION, 18_790)).toEqual({ id: 'research', version: APP_VERSION, port: 18_790 });
  });
});

describe('플랫폼 라우트', () => {
  let rig: HttpRig | undefined;
  let peer: Listener | undefined;

  afterEach(async () => {
    await rig?.close();
    await peer?.server.stop(true);
    rig = undefined;
    peer = undefined;
  });

  /** 알림 폴더에 dev 알림을 심고, 그 포트에 dev 로 답하는 작은 서버를 띄운다(core 규칙의 알림 파일 꼴). */
  function dev(dir: string): number {
    peer = listen(0, (req) =>
      new URL(req.url).pathname === '/api/platforms/self'
        ? Response.json({ id: 'dev', name: 'Dev Agent', version: '3.8.0' })
        : new Response('없음', { status: 404 }),
    );
    const body = { id: 'dev', name: 'Dev Agent', version: '3.8.0', url: `http://127.0.0.1:${peer.port}/`, pid: process.pid };
    writeFileSync(join(dir, 'dev.json'), JSON.stringify(body), { mode: 0o600 });
    return peer.port;
  }

  test('GET /api/platforms: 자기는 지금(current), 알림이 없는 제품은 꺼짐', async () => {
    rig = httpRig({ peers: { runDir: runDir(), enabled: true } });
    expect(await rig.json<object>('GET', '/api/platforms', undefined, 200)).toEqual({
      platforms: [
        { id: 'dev', name: 'Dev Agent', label: '개발', current: false, running: false, url: null, port: null, version: null },
        {
          id: 'research',
          name: 'Research Agent',
          label: '연구',
          current: true,
          running: true,
          url: `${BASE}/`,
          port: PORT,
          version: APP_VERSION,
        },
        { id: 'video', name: 'Video Agent', label: '영상', current: false, running: false, url: null, port: null, version: null },
      ],
      // 찾기가 켜졌는가(core 0.1.3). 화면이 「찾기를 꺼 두었습니다」를 가른다
      discovery: true,
    });
    expect(await rig.json<object>('GET', '/api/platforms/self', undefined, 200)).toEqual({
      id: 'research',
      name: 'Research Agent',
      version: APP_VERSION,
    });
  });

  test('알림 파일이 있고 그 포트가 dev 로 답하면 떠 있음(주소, 버전)', async () => {
    const dir = runDir();
    const port = dev(dir);
    rig = httpRig({ peers: { runDir: dir, enabled: true } });
    const { platforms } = await rig.json<{ platforms: unknown[] }>('GET', '/api/platforms', undefined, 200);
    expect(platforms[0]).toEqual({
      id: 'dev',
      name: 'Dev Agent',
      label: '개발',
      current: false,
      running: true,
      url: `http://127.0.0.1:${port}/`,
      port,
      version: '3.8.0',
    });
    expect(platforms[2]).toMatchObject({ id: 'video', running: false });
  });

  test('꺼 두면(FORGESTEAD_PEERS=off) 자기 소개를 달지 않고(404) 다른 제품은 떠 있어도 꺼짐으로 본다. discovery 는 false', async () => {
    const dir = runDir();
    dev(dir);
    rig = httpRig({ peers: { runDir: dir, enabled: false } });
    expect((await rig.call('GET', '/api/platforms/self')).status).toBe(404);
    const { platforms, discovery } = await rig.json<{ platforms: { id: string; running: boolean }[]; discovery: boolean }>(
      'GET',
      '/api/platforms',
      undefined,
      200,
    );
    expect(platforms.map((p) => [p.id, p.running])).toEqual([
      ['dev', false],
      ['research', true],
      ['video', false],
    ]);
    // 화면은 이 값으로 다른 줄을 「꺼짐」이 아니라 「찾지 않음」으로 그린다
    expect(discovery).toBe(false);
  });

  test('시험 기본값은 끔이다(사용자의 알림 폴더를 읽지 않는다)', async () => {
    rig = httpRig();
    expect((await rig.call('GET', '/api/platforms/self')).status).toBe(404);
  });
});

/**
 * 실제 기동(main.ts): 요청을 받기 시작한 뒤 알림 파일을 쓰고, 끝낼 때(SIGTERM) 지운다. SIGHUP 에는 처리기를 달지 않는다.
 * 셸의 앱 설정은 빼고 임시 홈과 임시 알림 폴더로 띄운다. Claude 는 부르지 않는다(작업을 접수하지 않는다).
 */
describe('기동과 종료의 알림 파일', () => {
  /**
   * main.ts 를 자식으로 띄운다. `preload` 는 `bun run --preload` 로 함께 불러올 파일이다.
   * `wrap` 은 앞에 붙일 명령이다(`['nohup']`: SIGHUP 을 무시하게 해 두고 exec 하므로 pid 는 그대로다).
   */
  function spawnApp(home: string, port: number, extra: Record<string, string>, preload?: string, wrap: readonly string[] = []) {
    const shell = Object.fromEntries(
      Object.entries(cleanEnv()).filter(([k]) => !/^(ACCESS_|CLAUDE_|RESEARCH_AGENT_|FORGESTEAD_)/i.test(k)),
    );
    mkdirSync(join(home, 'user'), { recursive: true });
    const env = { ...shell, HOME: join(home, 'user'), USERPROFILE: join(home, 'user'), RESEARCH_AGENT_PORT: String(port), ...extra };
    const pre = preload === undefined ? [] : ['--preload', preload];
    return Bun.spawn([...wrap, process.execPath, '--no-env-file', 'run', ...pre, join(import.meta.dir, '../src/main.ts')], {
      cwd: home,
      env,
      stdout: 'ignore',
      stderr: 'ignore',
    });
  }

  async function freePort(): Promise<number> {
    const probe = listen(0);
    const port = probe.port;
    await probe.server.stop(true);
    return port;
  }

  async function up(port: number): Promise<boolean> {
    for (let i = 0; i < 300; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/api/system/status`)).ok) {
          return true;
        }
      } catch {
        // 아직 뜨지 않았다
      }
      await Bun.sleep(100);
    }
    return false;
  }

  const logOf = (home: string) => {
    const file = join(home, 'logs', 'research-agent.log');
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  };

  /** 알림 파일이 생길 때까지 기다린다(30초). 못 쓰면 앱 로그를 붙여 실패한다. */
  async function waitAnnounced(file: string, home: string): Promise<void> {
    for (let i = 0; i < 300 && !existsSync(file); i++) {
      await Bun.sleep(100);
    }
    expect(existsSync(file), `30초 안에 알림 파일을 쓰지 않았습니다\n${logOf(home)}`).toBe(true);
  }

  test('뜨면 research.json 을 쓰고, SIGTERM 으로 끝나면 지운다', async () => {
    const home = join(root, 'main-home');
    const dir = runDir();
    const port = await freePort();
    const app = spawnApp(home, port, { FORGESTEAD_RUN_DIR: dir });
    const file = join(dir, 'research.json');
    try {
      await waitAnnounced(file, home);
      expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
        id: 'research',
        name: 'Research Agent',
        version: APP_VERSION,
        url: `http://127.0.0.1:${port}/`,
        pid: app.pid,
      });
      // 알린 때는 이미 요청을 받는다(다른 플랫폼이 곧바로 확인 호출을 한다)
      const self = await fetch(`http://127.0.0.1:${port}/api/platforms/self`);
      expect(await self.json()).toEqual({ id: 'research', name: 'Research Agent', version: APP_VERSION });

      app.kill('SIGTERM');
      expect(await app.exited).toBe(0);
      expect(existsSync(file)).toBe(false);
    } finally {
      app.kill();
      await app.exited;
    }
  }, 60_000);

  // SIGHUP 처리기를 달지 않는다. 달면 nohup 이 맡겨 둔 무시 설정을 덮어써, nohup 으로 띄운 서버가 터미널을 닫을 때 꺼진다.
  // nohup 으로 띄워 SIGHUP 을 보내도 살아 있고 알림도 그대로인지 본다. Windows 는 이 신호가 없다
  test.skipIf(process.platform === 'win32')(
    'nohup 으로 띄우면 SIGHUP 뒤에도 살아 있고 research.json 이 남는다',
    async () => {
      const home = join(root, 'hup-home');
      const dir = runDir();
      const port = await freePort();
      const app = spawnApp(home, port, { FORGESTEAD_RUN_DIR: dir }, undefined, ['nohup']);
      const file = join(dir, 'research.json');
      try {
        await waitAnnounced(file, home);
        app.kill('SIGHUP');
        // 처리기가 있으면 곧 정리하고 끝난다(0). 2초 안에 끝나지 않으면 무시된 것으로 본다
        const ended = await Promise.race([app.exited, Bun.sleep(2_000).then(() => null)]);
        expect(ended, `SIGHUP 뒤에 끝났습니다(종료 코드 ${ended})\n${logOf(home)}`).toBeNull();
        expect(existsSync(file)).toBe(true);
        expect((await fetch(`http://127.0.0.1:${port}/api/platforms/self`)).status).toBe(200);
        // 끄는 길(SIGTERM)은 그대로 알림을 지운다
        app.kill('SIGTERM');
        expect(await app.exited).toBe(0);
        expect(existsSync(file)).toBe(false);
      } finally {
        app.kill();
        await app.exited;
      }
    },
    60_000,
  );

  // 처리되지 않은 예외는 정리 단계 없이 process.exit(1) 로 끝난다. 그때 지우는 것은 process.on('exit') 처리기 하나다
  test('처리되지 않은 예외로 끝나도(종료 코드 1) exit 처리기가 research.json 을 지운다', async () => {
    const home = join(root, 'crash-home');
    const dir = runDir();
    const trigger = join(root, 'crash-now');
    const app = spawnApp(
      home,
      await freePort(),
      { FORGESTEAD_RUN_DIR: dir, RA_TEST_THROW_FILE: trigger },
      join(import.meta.dir, 'support/throw-later.ts'),
    );
    const file = join(dir, 'research.json');
    try {
      await waitAnnounced(file, home);
      writeFileSync(trigger, '');
      expect(await app.exited).toBe(1);
      expect(logOf(home)).toContain('처리되지 않은 예외로 끝냅니다');
      expect(existsSync(file)).toBe(false);
    } finally {
      app.kill();
      await app.exited;
    }
  }, 60_000);

  test('FORGESTEAD_PEERS=off 로 띄우면 알림 파일을 쓰지 않고 자기 소개도 달지 않는다', async () => {
    const home = join(root, 'off-home');
    const dir = runDir();
    const port = await freePort();
    const app = spawnApp(home, port, { FORGESTEAD_RUN_DIR: dir, FORGESTEAD_PEERS: 'off' });
    try {
      expect(await up(port), `30초 안에 뜨지 않았습니다\n${logOf(home)}`).toBe(true);
      expect((await fetch(`http://127.0.0.1:${port}/api/platforms/self`)).status).toBe(404);
      expect((await fetch(`http://127.0.0.1:${port}/api/platforms`)).status).toBe(200);
      expect(existsSync(join(dir, 'research.json'))).toBe(false);
      // 임시 홈(HOME)의 기본 알림 폴더도 만들지 않는다
      expect(existsSync(join(home, 'user', '.forgestead'))).toBe(false);
    } finally {
      app.kill('SIGTERM');
      await app.exited;
    }
  }, 60_000);
});
