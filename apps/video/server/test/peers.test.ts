import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listen, type Listener } from '@forgestead/agent-core/http/listen.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { defaultRunDir } from '@forgestead/agent-core/platform/peers.ts';
import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import pkg from '../package.json' with { type: 'json' };
import { demoPeers } from '../scripts/demo-peers.ts';
import { smokeConfig } from '../scripts/smoke-config.ts';
import { DEFAULT_PORT } from '../src/app-info.ts';
import { ENV_KEYS, loadConfig } from '../src/config/config.ts';
import { videoSelf } from '../src/config/peers.ts';
import { type Harness, harness } from './support/harness.ts';
import { BASE, client } from './support/http.ts';

/**
 * 떠 있는 플랫폼 찾기의 video 쪽: 설정 키(`FORGESTEAD_*`), 라우트(`GET /api/platforms`, `/api/platforms/self`),
 * 실제 기동(main.ts)의 알림 파일 쓰기와 지우기. 알림 폴더는 늘 임시 폴더다. 실제 `~/.forgestead` 에 쓰지 않는다.
 * 찾는 규칙 자체(pid, 자기 소개 확인, 파일 검사)는 core 의 시험이 본다.
 */

const root = mkdtempSync(join(tmpdir(), 'video-peers-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let seq = 0;
/** 알림 폴더. core 규칙대로 0700 으로 만든다(umask 가 002 인 곳에서도 폴더 확인에 걸리지 않게). */
function runDir(): string {
  const dir = join(root, `run-${++seq}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

describe('설정 키(FORGESTEAD_RUN_DIR, FORGESTEAD_PEERS)', () => {
  test('세 제품이 같이 쓰는 키 이름이다', () => {
    expect(ENV_KEYS.runDir).toBe('FORGESTEAD_RUN_DIR');
    expect(ENV_KEYS.peers).toBe('FORGESTEAD_PEERS');
  });

  test('비우면 켜져 있고 알림 폴더는 ~/.forgestead/run', () => {
    expect(loadConfig({}, new Map(), root).peers).toEqual({ runDir: defaultRunDir(), enabled: true });
    // .env 틀처럼 키만 두고 값을 비운 것도 같다
    const blank = new Map([
      ['FORGESTEAD_RUN_DIR', ''],
      ['FORGESTEAD_PEERS', ''],
    ]);
    expect(loadConfig({}, blank, root).peers).toEqual({ runDir: defaultRunDir(), enabled: true });
  });

  test('FORGESTEAD_PEERS=off 면 끈다. OS 환경이 .env 보다 먼저다', () => {
    expect(loadConfig({}, new Map([['FORGESTEAD_PEERS', 'off']]), root).peers.enabled).toBe(false);
    expect(loadConfig({ FORGESTEAD_PEERS: 'OFF ' }, new Map(), root).peers.enabled).toBe(false);
    expect(loadConfig({ FORGESTEAD_PEERS: 'on' }, new Map([['FORGESTEAD_PEERS', 'off']]), root).peers.enabled).toBe(true);
  });

  test('FORGESTEAD_RUN_DIR 는 절대 경로만 받는다(상대 경로는 기본 폴더)', () => {
    const dir = join(root, 'shared-run');
    expect(loadConfig({}, new Map([['FORGESTEAD_RUN_DIR', dir]]), root).peers.runDir).toBe(dir);
    expect(loadConfig({ FORGESTEAD_RUN_DIR: 'run' }, new Map(), root).peers.runDir).toBe(defaultRunDir());
  });

  test('시연 서버는 FORGESTEAD_* 를 보지 않고 끈다. VIDEO_AGENT_DEMO_RUN_DIR(절대 경로)를 주면 그 폴더만 본다', () => {
    const home = join(root, 'demo-home');
    const off = { runDir: join(home, 'run'), enabled: false };
    expect(demoPeers({}, home)).toEqual(off);
    expect(demoPeers({ FORGESTEAD_PEERS: 'on', FORGESTEAD_RUN_DIR: '/shared/run' }, home)).toEqual(off);
    expect(demoPeers({ VIDEO_AGENT_DEMO_RUN_DIR: 'relative/run' }, home)).toEqual(off);
    const dir = join(root, 'demo-run');
    expect(demoPeers({ VIDEO_AGENT_DEMO_RUN_DIR: ` ${dir} ` }, home)).toEqual({ runDir: dir, enabled: true });
  });

  test('자기 소개는 video, 이 판의 버전, 실제로 연 포트', () => {
    expect(videoSelf(pkg.version, 18_790)).toEqual({ id: 'video', version: pkg.version, port: 18_790 });
  });
});

describe('플랫폼 라우트', () => {
  let h: Harness | undefined;
  let peer: Listener | undefined;

  afterEach(async () => {
    await h?.close();
    await peer?.server.stop(true);
    h = undefined;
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
    h = harness({ peers: { runDir: runDir(), enabled: true } });
    const c = client(h);
    expect(await (await c.get('/api/platforms')).json()).toEqual({
      platforms: [
        { id: 'dev', name: 'Dev Agent', label: '개발', current: false, running: false, url: null, port: null, version: null },
        { id: 'research', name: 'Research Agent', label: '연구', current: false, running: false, url: null, port: null, version: null },
        {
          id: 'video',
          name: 'Video Agent',
          label: '영상',
          current: true,
          running: true,
          url: `${BASE}/`,
          port: DEFAULT_PORT,
          version: pkg.version,
        },
      ],
      // 찾기가 켜졌는가(core 0.1.3). 화면이 「찾기를 꺼 두었습니다」를 가른다
      discovery: true,
    });
    expect(await (await c.get('/api/platforms/self')).json()).toEqual({ id: 'video', name: 'Video Agent', version: pkg.version });
  });

  test('알림 파일이 있고 그 포트가 dev 로 답하면 떠 있음(주소, 버전)', async () => {
    const dir = runDir();
    const port = dev(dir);
    h = harness({ peers: { runDir: dir, enabled: true } });
    const { platforms } = (await (await client(h).get('/api/platforms')).json()) as { platforms: unknown[] };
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
    expect(platforms[1]).toMatchObject({ id: 'research', running: false });
  });

  test('꺼 두면(FORGESTEAD_PEERS=off) 자기 소개를 달지 않고(404) 다른 제품은 떠 있어도 꺼짐으로 본다. discovery 는 false', async () => {
    const dir = runDir();
    dev(dir);
    h = harness({ peers: { runDir: dir, enabled: false } });
    const c = client(h);
    expect((await c.get('/api/platforms/self')).status).toBe(404);
    const { platforms, discovery } = (await (await c.get('/api/platforms')).json()) as {
      platforms: { id: string; running: boolean }[];
      discovery: boolean;
    };
    expect(platforms.map((p) => [p.id, p.running])).toEqual([
      ['dev', false],
      ['research', false],
      ['video', true],
    ]);
    // 화면은 이 값으로 다른 줄을 「꺼짐」이 아니라 「찾지 않음」으로 그린다
    expect(discovery).toBe(false);
  });

  test('시험 기본값은 끔이다(사용자의 알림 폴더를 읽지 않는다)', async () => {
    h = harness();
    expect(h.config.peers.enabled).toBe(false);
    expect((await client(h).get('/api/platforms/self')).status).toBe(404);
  });
});

/**
 * 실제 기동(main.ts): 요청을 받기 시작한 뒤 알림 파일을 쓰고, 끝날 때(SIGTERM, 처리되지 않은 예외) 지운다.
 * SIGHUP 처리기는 없다(nohup 으로 띄운 서버가 SIGHUP 뒤에도 살아 있다).
 * 셸의 앱 설정은 빼고 임시 홈, 임시 HOME, 임시 알림 폴더로 띄운다. Claude 는 부르지 않는다(작업을 접수하지 않는다).
 */
describe('기동과 종료의 알림 파일', () => {
  const MAIN = join(import.meta.dir, '../src/main.ts');
  /** 알림 파일이 생기면 처리되지 않은 예외를 던지는 미리 읽기 파일 */
  const THROW_AFTER_ANNOUNCE = join(import.meta.dir, 'support/throw-after-announce.ts');
  let homes = 0;

  async function freePort(): Promise<number> {
    const probe = listen(0);
    const port = probe.port;
    await probe.server.stop(true);
    return port;
  }

  /**
   * main.ts 를 자식으로 띄운다. 셸의 `VIDEO_AGENT_*`, `FORGESTEAD_*` 등은 지우고 `extra` 만 준다.
   * `wrap` 은 앞에 붙일 명령(`nohup`)이다. nohup 은 자기 pid 그대로 bun 을 실행한다.
   */
  async function startMain(extra: Record<string, string>, preload: readonly string[] = [], wrap: readonly string[] = []) {
    const home = join(root, `main-home-${++homes}`);
    mkdirSync(join(home, 'user'), { recursive: true });
    const port = await freePort();
    const shell = Object.fromEntries(Object.entries(cleanEnv()).filter(([k]) => !/^(ACCESS_|CLAUDE_|VIDEO_|FORGESTEAD_)/i.test(k)));
    const env = { ...shell, HOME: join(home, 'user'), USERPROFILE: join(home, 'user'), VIDEO_AGENT_PORT: String(port), ...extra };
    // `--preload` 는 `run` 뒤에 둔다(앞에 두면 Bun 1.3.14 는 도움말만 찍고 0 으로 끝난다)
    const args = [...wrap, process.execPath, '--no-env-file', 'run', ...preload.flatMap((p) => ['--preload', p]), MAIN];
    const app = Bun.spawn(args, { cwd: home, env, stdout: 'ignore', stderr: 'ignore' });
    return { app, home, port };
  }

  const logOf = (home: string): string => {
    const file = join(home, 'logs', 'video-agent.log');
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  };

  /** 알림 파일이 생길 때까지 기다린다(30초). 못 쓰면 앱 로그를 붙여 실패한다. */
  async function waitAnnounced(file: string, home: string): Promise<void> {
    for (let i = 0; i < 300 && !existsSync(file); i++) {
      await Bun.sleep(100);
    }
    expect(existsSync(file), `30초 안에 알림 파일을 쓰지 않았습니다\n${logOf(home)}`).toBe(true);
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

  test('뜨면 video.json 을 쓰고, SIGTERM 으로 끝나면 지운다', async () => {
    const dir = runDir();
    const { app, home, port } = await startMain({ FORGESTEAD_RUN_DIR: dir });
    const file = join(dir, 'video.json');
    try {
      await waitAnnounced(file, home);
      expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
        id: 'video',
        name: 'Video Agent',
        version: pkg.version,
        url: `http://127.0.0.1:${port}/`,
        pid: app.pid,
      });
      // 알린 때는 이미 요청을 받는다(다른 플랫폼이 곧바로 확인 호출을 한다)
      const self = await fetch(`http://127.0.0.1:${port}/api/platforms/self`);
      expect(await self.json()).toEqual({ id: 'video', name: 'Video Agent', version: pkg.version });
      // 목록의 지금 줄은 실제로 연 포트다(화면의 이 PC 판정이 이 포트를 화면 포트와 맞춰 본다. 8790 이 아닌 빈 포트로 띄웠다)
      const list = (await (await fetch(`http://127.0.0.1:${port}/api/platforms`)).json()) as { platforms: { current: boolean }[] };
      expect(list.platforms.find((p) => p.current)).toMatchObject({ id: 'video', port, url: `http://127.0.0.1:${port}/` });

      app.kill('SIGTERM');
      expect(await app.exited).toBe(0);
      expect(existsSync(file)).toBe(false);
    } finally {
      app.kill();
      await app.exited;
    }
  }, 60_000);

  // SIGHUP 처리기를 달면 nohup 의 무시 설정을 덮어써, nohup 으로 띄운 서버가 터미널을 닫을 때(SIGHUP) 꺼진다.
  // 처리기가 없으면 살아 있고 알림도 그대로다(Windows 는 nohup 과 이 신호가 없다)
  test.skipIf(process.platform === 'win32')(
    'nohup 으로 띄우면 SIGHUP 뒤에도 살아 있고 video.json 이 남는다',
    async () => {
      const dir = runDir();
      const { app, home, port } = await startMain({ FORGESTEAD_RUN_DIR: dir }, [], ['nohup']);
      const file = join(dir, 'video.json');
      try {
        await waitAnnounced(file, home);
        app.kill('SIGHUP');
        // 처리기가 있으면 정리 단계가 돌아 1초 안에 끝난다. 3초 기다려도 끝나지 않아야 한다
        const after = await Promise.race([app.exited.then((code) => `끝남(${code})`), Bun.sleep(3000).then(() => '살아 있음')]);
        expect(after, logOf(home)).toBe('살아 있음');
        expect(existsSync(file)).toBe(true);
        expect(await (await fetch(`http://127.0.0.1:${port}/api/platforms/self`)).json()).toEqual({
          id: 'video',
          name: 'Video Agent',
          version: pkg.version,
        });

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

  // 정리 단계를 거치지 않는 길(처리되지 않은 예외 -> process.exit(1))은 process.on('exit') 가 지운다
  test('처리되지 않은 예외로 끝나도(1) video.json 을 지운다', async () => {
    const dir = runDir();
    const { app, home } = await startMain({ FORGESTEAD_RUN_DIR: dir }, [THROW_AFTER_ANNOUNCE]);
    const file = join(dir, 'video.json');
    try {
      expect(await app.exited, logOf(home)).toBe(1);
      expect(logOf(home)).toContain('시험용 예외');
      expect(existsSync(file)).toBe(false);
    } finally {
      app.kill();
      await app.exited;
    }
  }, 60_000);

  test('FORGESTEAD_PEERS=off 로 띄우면 알림 파일을 쓰지 않고 자기 소개도 달지 않는다', async () => {
    const dir = runDir();
    const { app, home, port } = await startMain({ FORGESTEAD_RUN_DIR: dir, FORGESTEAD_PEERS: 'off' });
    try {
      expect(await up(port), `30초 안에 뜨지 않았습니다\n${logOf(home)}`).toBe(true);
      expect((await fetch(`http://127.0.0.1:${port}/api/platforms/self`)).status).toBe(404);
      expect((await fetch(`http://127.0.0.1:${port}/api/platforms`)).status).toBe(200);
      expect(existsSync(join(dir, 'video.json'))).toBe(false);
      // 임시 HOME 의 기본 알림 폴더도 만들지 않는다
      expect(existsSync(join(home, 'user', '.forgestead'))).toBe(false);
    } finally {
      app.kill('SIGTERM');
      await app.exited;
    }
  }, 60_000);
});

/**
 * 사람이 쓰지 않는 인스턴스: 시연(`bun run demo`)과 스모크는 찾기를 끈다. 시연은 실제로 띄워 본다.
 * 셸의 `FORGESTEAD_*` 가 켜져 있고 그 폴더에 떠 있는 dev 가 있어도 시연은 찾지 않고 자기 소개도 달지 않는다.
 */
describe('시연과 스모크는 다른 플랫폼을 찾지 않는다', () => {
  let peer: Listener | undefined;
  afterEach(async () => {
    await peer?.server.stop(true);
    peer = undefined;
  });

  /** 알림 폴더에 떠 있는 dev(살아 있는 pid, dev 로 답하는 포트)를 심는다. */
  function liveDev(dir: string): void {
    peer = listen(0, (req) =>
      new URL(req.url).pathname === '/api/platforms/self'
        ? Response.json({ id: 'dev', name: 'Dev Agent', version: '3.8.0' })
        : new Response('없음', { status: 404 }),
    );
    const body = { id: 'dev', name: 'Dev Agent', version: '3.8.0', url: `http://127.0.0.1:${peer.port}/`, pid: process.pid };
    writeFileSync(join(dir, 'dev.json'), JSON.stringify(body), { mode: 0o600 });
  }

  /** 시연 서버를 빈 포트로 띄워 자기 소개 상태와 dev 줄을 돌려준다. */
  async function demo(extra: Record<string, string>): Promise<{ self: number; devRunning: boolean }> {
    const user = mkdtempSync(join(root, 'demo-user-'));
    const probe = listen(0);
    const port = probe.port;
    await probe.server.stop(true);
    const shell = Object.fromEntries(Object.entries(cleanEnv()).filter(([k]) => !/^(ACCESS_|CLAUDE_|VIDEO_|FORGESTEAD_)/i.test(k)));
    const env = {
      ...shell,
      HOME: user,
      USERPROFILE: user,
      VIDEO_AGENT_PORT: String(port),
      VIDEO_AGENT_DEMO_SEED: '0',
      VIDEO_AGENT_DEMO_STEP_MS: '0',
      ...extra,
    };
    const app = Bun.spawn([process.execPath, '--no-env-file', 'run', join(import.meta.dir, '../scripts/demo-server.ts')], {
      cwd: user,
      env,
      stdout: 'ignore',
      stderr: 'ignore',
    });
    try {
      let up = false;
      for (let i = 0; i < 300 && !up; i++) {
        up = await fetch(`http://127.0.0.1:${port}/api/system/status`).then(
          (r) => r.ok,
          () => false,
        );
        if (!up) {
          await Bun.sleep(100);
        }
      }
      expect(up, '30초 안에 시연 서버가 뜨지 않았습니다').toBe(true);
      const self = (await fetch(`http://127.0.0.1:${port}/api/platforms/self`)).status;
      const { platforms } = (await (await fetch(`http://127.0.0.1:${port}/api/platforms`)).json()) as {
        platforms: { id: string; running: boolean }[];
      };
      return { self, devRunning: platforms.find((p) => p.id === 'dev')!.running };
    } finally {
      app.kill('SIGTERM');
      await app.exited;
    }
  }

  test('시연은 셸의 FORGESTEAD_* 가 켜져 있어도 찾지 않고 자기 소개를 달지 않는다', async () => {
    const dir = runDir();
    liveDev(dir);
    expect(await demo({ FORGESTEAD_RUN_DIR: dir, FORGESTEAD_PEERS: 'on' })).toEqual({ self: 404, devRunning: false });
  }, 60_000);

  test('시연에 VIDEO_AGENT_DEMO_RUN_DIR 를 주면 그 폴더만 보고, 자기 소개에 답한다(알리지는 않는다)', async () => {
    const dir = runDir();
    liveDev(dir);
    expect(await demo({ VIDEO_AGENT_DEMO_RUN_DIR: dir })).toEqual({ self: 200, devRunning: true });
    expect(existsSync(join(dir, 'video.json'))).toBe(false);
  }, 60_000);

  test('스모크는 smokeConfig 로 찾기를 끈다(--serve 로 띄워도)', () => {
    const base = loadConfig({ FORGESTEAD_PEERS: 'on', FORGESTEAD_RUN_DIR: join(root, 'shared') }, new Map(), root);
    expect(base.peers.enabled).toBe(true);
    const config = smokeConfig(base, 'haiku');
    expect(config.model).toBe('haiku');
    expect(config.peers).toEqual({ runDir: join(root, 'shared'), enabled: false });
    // 스모크는 실제 Claude 를 불러 시험에서 띄우지 못한다. 설정을 이 함수로만 만드는지 소스로 본다
    const smoke = readFileSync(join(import.meta.dir, '../scripts/video-smoke.ts'), 'utf8');
    expect(smoke).toContain('const config = smokeConfig(base, MODEL);');
  });
});
