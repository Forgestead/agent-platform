import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { PLATFORMS } from '../src/api/peers.ts';
import {
  announcePlatform,
  defaultRunDir,
  type PeerGet,
  type PeerOptions,
  peerOptionsFromEnv,
  platformIdentity,
  readAnnouncement,
} from '../src/platform/peers.ts';
import { provingPeer } from './support/fake-peer.ts';

// 실제 `~/.forgestead` 는 건드리지 않는다. 시험마다 임시 폴더 아래의 새 폴더를 쓴다.
const root = mkdtempSync(join(tmpdir(), 'agent-core-peers-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const POSIX = process.platform !== 'win32';
/** 어떤 OS 에서도 프로세스가 될 수 없는 pid(Linux, macOS 의 상한 밖이고 Windows 의 4 의 배수도 아니다). */
const DEAD_PID = 0x7fffffff;

/** 아무도 답하지 않는다(진짜 포트를 부르지 않게 늘 넣는다). */
const nobody: PeerGet = async () => {
  throw new Error('연결 거부');
};

/** 적어 둔 포트만 그 id 로 답한다. 부른 포트를 적어 둔다. */
function answering(ports: Record<number, string>): { readonly get: PeerGet; readonly calls: number[] } {
  const calls: number[] = [];
  return {
    calls,
    get: async (port) => {
      calls.push(port);
      const id = ports[port];
      if (id === undefined) {
        throw new Error('연결 거부');
      }
      return { status: 200, body: JSON.stringify({ id, version: '1.0.0' }) };
    },
  };
}

let seq = 0;
function options(extra: Partial<PeerOptions> = {}): PeerOptions {
  seq += 1;
  return { runDir: join(root, `run-${seq}`, 'nested'), enabled: true, get: nobody, ...extra };
}

function fileOf(opts: PeerOptions, id: string): string {
  return join(opts.runDir, `${id}.json`);
}

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
}

describe('알려진 플랫폼 표', () => {
  test('개발, 연구, 영상 셋이 이 순서로 있다', () => {
    expect(PLATFORMS.map((p) => [p.id, p.name, p.label, p.defaultPort])).toEqual([
      ['dev', 'Dev Agent', '개발', 8777],
      ['research', 'Research Agent', '연구', 8780],
      ['video', 'Video Agent', '영상', 8790],
    ]);
  });

  test('자기 소개는 id, 이름, 버전만 준다(포트와 pid 는 주지 않는다)', () => {
    expect(platformIdentity({ id: 'research', version: '0.2.0', port: 8780 })).toEqual({
      id: 'research',
      name: 'Research Agent',
      version: '0.2.0',
    });
  });

  test('잘못된 self(표에 없는 id, 범위 밖 포트)는 던진다', () => {
    expect(() => platformIdentity({ id: 'music' as 'dev', version: '1', port: 1 })).toThrow('알 수 없는 플랫폼');
    for (const port of [0, -1, 65536, 8777.5, Number.NaN]) {
      expect(() => platformIdentity({ id: 'dev', version: '1', port })).toThrow(RangeError);
    }
  });
});

describe('환경에서 옵션 만들기', () => {
  const fallback = join('/home/u', '.forgestead', 'run');

  test('기본 폴더는 홈의 .forgestead/run 이고 켜져 있다', () => {
    expect(defaultRunDir('/home/u')).toBe(fallback);
    expect(peerOptionsFromEnv({}, '/home/u')).toEqual({ runDir: fallback, enabled: true });
  });

  test('FORGESTEAD_RUN_DIR 로 폴더를 바꾼다(절대 경로, 빈 값은 기본)', () => {
    const dir = join(root, 'custom');
    expect(peerOptionsFromEnv({ FORGESTEAD_RUN_DIR: dir }, '/home/u').runDir).toBe(dir);
    expect(peerOptionsFromEnv({ FORGESTEAD_RUN_DIR: ` ${dir}\r` }, '/home/u').runDir).toBe(dir);
    expect(peerOptionsFromEnv({ FORGESTEAD_RUN_DIR: '  ' }, '/home/u').runDir).toBe(fallback);
  });

  test('앞의 ~/ 는 홈으로 푼다', () => {
    expect(peerOptionsFromEnv({ FORGESTEAD_RUN_DIR: '~/.forgestead/demo' }, '/home/u').runDir).toBe(
      resolve('/home/u', '.forgestead', 'demo'),
    );
    expect(peerOptionsFromEnv({ FORGESTEAD_RUN_DIR: '~' }, '/home/u').runDir).toBe(resolve('/home/u'));
  });

  test('절대 경로가 아니면 기본 폴더를 쓴다(제품마다 띄운 폴더가 달라 서로 못 찾는다)', () => {
    for (const value of ['rel/run', './run', '~other/run', 'run']) {
      expect(peerOptionsFromEnv({ FORGESTEAD_RUN_DIR: value }, '/home/u').runDir).toBe(fallback);
    }
  });

  test('FORGESTEAD_PEERS 가 off(false, no, 0)면 끈다. 그 밖의 값은 켠 것으로 본다', () => {
    for (const value of ['off', 'OFF', ' off\r', 'false', 'no', '0']) {
      expect(peerOptionsFromEnv({ FORGESTEAD_PEERS: value }, '/home/u').enabled).toBe(false);
    }
    for (const value of [undefined, '', 'on', 'true', '1', 'yes']) {
      expect(peerOptionsFromEnv({ FORGESTEAD_PEERS: value }, '/home/u').enabled).toBe(true);
    }
  });
});

describe('알리기', () => {
  test('뜰 때 <runDir>/<id>.json 을 쓴다(폴더가 없으면 만든다, 임시 파일을 남기지 않는다)', async () => {
    const opts = options();
    const before = Date.now();
    const handle = announcePlatform({ id: 'research', version: '0.2.0', port: 18780 }, opts);
    try {
      expect(await handle.written).toBe(true);
      expect(readdirSync(opts.runDir)).toEqual(['research.json']);
      const written = readJson(fileOf(opts, 'research'));
      expect(written).toMatchObject({
        id: 'research',
        name: 'Research Agent',
        version: '0.2.0',
        url: 'http://127.0.0.1:18780/',
        pid: process.pid,
      });
      expect(Object.keys(written).sort()).toEqual(['id', 'name', 'pid', 'proof', 'startedAt', 'token', 'url', 'version']);
      expect(written.token).toMatch(/^[0-9a-f]{32}$/);
      // 이 제품은 확인 호출에 증명을 붙여 답한다는 표시(0.1.3 부터)
      expect(written.proof).toBe('hmac-sha256');
      const startedAt = Date.parse(written.startedAt as string);
      expect(startedAt).toBeGreaterThanOrEqual(before);
      expect(startedAt).toBeLessThanOrEqual(Date.now());
      expect(readAnnouncement('research', opts.runDir)).toMatchObject({
        id: 'research',
        url: 'http://127.0.0.1:18780/',
        port: 18780,
        pid: process.pid,
        startedAt: written.startedAt,
        token: written.token,
        proof: true,
      });
    } finally {
      handle.close();
    }
  });

  test.skipIf(!POSIX)('폴더는 0700, 파일은 0600 으로 만든다(.forgestead 와 run 둘 다)', async () => {
    const opts = options();
    const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18777 }, opts);
    try {
      expect(await handle.written).toBe(true);
      expect(lstatSync(opts.runDir).mode & 0o777).toBe(0o700);
      expect(lstatSync(join(opts.runDir, '..')).mode & 0o777).toBe(0o700);
      expect(lstatSync(fileOf(opts, 'dev')).mode & 0o777).toBe(0o600);
    } finally {
      handle.close();
    }
  });

  test('끝날 때 지운다. 두 번 불러도 된다', async () => {
    const opts = options();
    const handle = announcePlatform({ id: 'video', version: '0.2.0', port: 18790 }, opts);
    expect(await handle.written).toBe(true);
    expect(existsSync(fileOf(opts, 'video'))).toBe(true);
    handle.close();
    expect(existsSync(fileOf(opts, 'video'))).toBe(false);
    handle.close();
    expect(readdirSync(opts.runDir)).toEqual([]);
  });

  test('쓰기 전에 close 를 부르면 알림이 남지 않는다', async () => {
    const opts = options();
    const handle = announcePlatform({ id: 'video', version: '0.2.0', port: 18790 }, opts);
    handle.close();
    expect(await handle.written).toBe(false);
    expect(existsSync(fileOf(opts, 'video'))).toBe(false);
  });

  test('꺼져 있으면 폴더도 파일도 만들지 않는다', async () => {
    const opts = options({ enabled: false });
    const handle = announcePlatform({ id: 'dev', version: '3.7.3', port: 18777 }, opts);
    expect(await handle.written).toBe(false);
    expect(existsSync(opts.runDir)).toBe(false);
    handle.close();
    expect(existsSync(opts.runDir)).toBe(false);
  });

  test('쓰지 못해도 던지지 않는다(제품 기동을 막지 않는다)', async () => {
    const blocker = join(root, 'blocker');
    writeFileSync(blocker, '폴더가 아니다', 'utf8');
    const handle = announcePlatform(
      { id: 'dev', version: '3.7.3', port: 18777 },
      { runDir: join(blocker, 'run'), enabled: true, get: nobody },
    );
    expect(await handle.written).toBe(false);
    handle.close();
    expect(readFileSync(blocker, 'utf8')).toBe('폴더가 아니다');
  });

  test('잘못된 self 는 바로 던진다(꺼져 있어도)', () => {
    const opts = options();
    for (const port of [0, -1, 65536, 8777.5, Number.NaN]) {
      expect(() => announcePlatform({ id: 'dev', version: '3.7.3', port }, opts)).toThrow(RangeError);
      expect(() => announcePlatform({ id: 'dev', version: '3.7.3', port }, { ...opts, enabled: false })).toThrow(RangeError);
    }
    expect(() => announcePlatform({ id: 'music' as 'dev', version: '1', port: 18777 }, opts)).toThrow('알 수 없는 플랫폼');
    expect(existsSync(opts.runDir)).toBe(false);
  });

  // 0.1.2 의 첫 판은 임시 이름이 `<id>.json.<pid>.tmp` 였다. 그 자리에 링크를 심으면 가리키는 파일이 덮어써졌다
  test.skipIf(!POSIX)('임시 이름을 맞혀 심어 둔 링크로 다른 파일을 덮어쓰지 못한다', async () => {
    const opts = options();
    mkdirSync(opts.runDir, { recursive: true, mode: 0o700 });
    const victim = join(root, 'victim.txt');
    writeFileSync(victim, '건드리면 안 되는 파일', 'utf8');
    symlinkSync(victim, `${fileOf(opts, 'dev')}.${process.pid}.tmp`);
    const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18777 }, opts);
    try {
      expect(await handle.written).toBe(true);
      expect(readFileSync(victim, 'utf8')).toBe('건드리면 안 되는 파일');
      expect(lstatSync(fileOf(opts, 'dev')).isFile()).toBe(true);
      expect(readAnnouncement('dev', opts.runDir)).toMatchObject({ port: 18777 });
    } finally {
      handle.close();
    }
  });
});

describe('알림 폴더를 믿을 수 없을 때', () => {
  test.skipIf(!POSIX)('링크로 만든 폴더에는 알리지 않는다', async () => {
    const real = join(root, 'real-run');
    mkdirSync(real, { mode: 0o700 });
    const link = join(root, 'linked-run');
    symlinkSync(real, link);
    const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18777 }, { runDir: link, enabled: true, get: nobody });
    expect(await handle.written).toBe(false);
    handle.close();
    expect(readdirSync(real)).toEqual([]);
  });

  test.skipIf(!POSIX)('남이 쓸 수 있는 폴더에는 알리지 않는다(있던 폴더의 권한을 고치지도 않는다)', async () => {
    const opts = options();
    mkdirSync(opts.runDir, { recursive: true });
    chmodSync(opts.runDir, 0o777);
    const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18777 }, opts);
    expect(await handle.written).toBe(false);
    handle.close();
    expect(readdirSync(opts.runDir)).toEqual([]);
    expect(lstatSync(opts.runDir).mode & 0o777).toBe(0o777);
  });
});

describe('이미 있는 알림', () => {
  /** 같은 제품의 다른 인스턴스가 남긴 알림을 심는다. 기본은 0.1.2 꼴(증명 표시 없음)이다. */
  function plantDev(opts: PeerOptions, port: number, pid: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
    mkdirSync(opts.runDir, { recursive: true, mode: 0o700 });
    const body = {
      id: 'dev',
      name: 'Dev Agent',
      version: '3.7.3',
      url: `http://127.0.0.1:${port}/`,
      pid,
      startedAt: '2026-12-13T00:00:00.000Z',
      token: 'f'.repeat(32),
      ...extra,
    };
    writeFileSync(fileOf(opts, 'dev'), JSON.stringify(body), 'utf8');
    return body;
  }

  test('증명 표시가 있는 알림: 맞는 증명으로 답하면 덮어쓰지 않는다', async () => {
    const base = options();
    const peer = provingPeer(base.runDir, { 18777: 'dev' });
    const opts = { ...base, get: peer.get };
    const first = plantDev(opts, 18777, process.pid, { proof: 'hmac-sha256' });
    const second = announcePlatform({ id: 'dev', version: '3.8.0', port: 18778 }, opts);
    expect(await second.written).toBe(false);
    expect(peer.calls).toEqual([18777]);
    expect(readJson(fileOf(opts, 'dev'))).toEqual(first);
  });

  test('증명 표시가 있는 알림: 같은 id 로 답해도 증명이 없으면 덮어쓴다(pid 를 다시 쓴 다른 프로그램이 그 포트에 있다)', async () => {
    const peer = answering({ 18777: 'dev' });
    const opts = options({ get: peer.get });
    plantDev(opts, 18777, process.pid, { proof: 'hmac-sha256' });
    const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18778 }, opts);
    try {
      expect(await handle.written).toBe(true);
      expect(peer.calls).toEqual([18777]);
      expect(readAnnouncement('dev', opts.runDir)).toMatchObject({ port: 18778, proof: true });
    } finally {
      handle.close();
    }
  });

  test('0.1.2 가 쓴 알림(증명 표시 없음): 같은 제품이 살아서 id 로 답하면 덮어쓰지 않는다. close 도 그 알림을 지우지 않는다', async () => {
    const peer = answering({ 18777: 'dev' });
    const opts = options({ get: peer.get });
    const first = plantDev(opts, 18777, process.pid);
    const second = announcePlatform({ id: 'dev', version: '3.8.0', port: 18778 }, opts);
    expect(await second.written).toBe(false);
    expect(peer.calls).toEqual([18777]);
    expect(readJson(fileOf(opts, 'dev'))).toEqual(first);
    second.close();
    expect(readJson(fileOf(opts, 'dev'))).toEqual(first);
    expect(readdirSync(opts.runDir)).toEqual(['dev.json']);
  });

  test('진짜 알림 둘: 먼저 뜬 것이 답하는 동안 나중 것은 알리지 않고, 나중 것이 끝나도 먼저 것이 남는다', async () => {
    const base = options();
    const peer = provingPeer(base.runDir, { 18777: 'dev' });
    const opts = { ...base, get: peer.get };
    const first = announcePlatform({ id: 'dev', version: '3.8.0', port: 18777 }, opts);
    expect(await first.written).toBe(true);
    const second = announcePlatform({ id: 'dev', version: '3.8.0', port: 18778 }, opts);
    expect(await second.written).toBe(false);
    second.close();
    expect(readAnnouncement('dev', opts.runDir)).toMatchObject({ port: 18777 });
    first.close();
    expect(existsSync(fileOf(opts, 'dev'))).toBe(false);
  });

  test('pid 가 죽은 알림은 부르지 않고 덮어쓴다(그 포트에 무엇이 답하든)', async () => {
    const peer = answering({ 18777: 'dev' });
    const opts = options({ get: peer.get });
    plantDev(opts, 18777, DEAD_PID);
    const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18778 }, opts);
    try {
      expect(await handle.written).toBe(true);
      expect(peer.calls).toEqual([]);
      expect(readAnnouncement('dev', opts.runDir)).toMatchObject({ port: 18778, version: '3.8.0', pid: process.pid });
    } finally {
      handle.close();
    }
  });

  test('자기 포트를 가리키는 알림은 부르지 않고 덮어쓴다(앞 실행이 남긴 것이고 그 pid 를 다른 프로세스가 쓴다)', async () => {
    const peer = answering({ 18777: 'dev' });
    const opts = options({ get: peer.get });
    plantDev(opts, 18777, process.pid);
    const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18777 }, opts);
    try {
      expect(await handle.written).toBe(true);
      expect(peer.calls).toEqual([]);
      expect(readAnnouncement('dev', opts.runDir)).toMatchObject({ version: '3.8.0' });
    } finally {
      handle.close();
    }
  });

  test('그 포트가 답하지 않거나 다른 제품이 답하면 덮어쓴다', async () => {
    const cases: Array<Record<number, string>> = [{}, { 18777: 'video' }];
    for (const ports of cases) {
      const peer = answering(ports);
      const opts = options({ get: peer.get });
      plantDev(opts, 18777, process.pid);
      const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18778 }, opts);
      expect(await handle.written).toBe(true);
      expect(peer.calls).toEqual([18777]);
      expect(readAnnouncement('dev', opts.runDir)).toMatchObject({ port: 18778 });
      expect(readdirSync(opts.runDir)).toEqual(['dev.json']);
      handle.close();
    }
  });

  test('먼저 뜬 것을 확인하는 동안 close 를 부르면 쓰지 않는다', async () => {
    let answer = (): void => {};
    const opts = options({
      get: () =>
        new Promise((done) => {
          answer = () => done({ status: 404, body: '' });
        }),
    });
    const first = plantDev(opts, 18777, process.pid);
    const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18778 }, opts);
    await Bun.sleep(10);
    handle.close();
    answer();
    expect(await handle.written).toBe(false);
    expect(readJson(fileOf(opts, 'dev'))).toEqual(first);
  });
});

describe('끝날 때 지우기', () => {
  test('파일의 pid 가 남의 것이면 지우지 않는다', async () => {
    const opts = options();
    const handle = announcePlatform({ id: 'dev', version: '3.7.3', port: 18777 }, opts);
    expect(await handle.written).toBe(true);
    const other = { ...readJson(fileOf(opts, 'dev')), pid: process.pid + 1, url: 'http://127.0.0.1:18779/' };
    writeFileSync(fileOf(opts, 'dev'), JSON.stringify(other), 'utf8');
    handle.close();
    expect(readJson(fileOf(opts, 'dev'))).toEqual(other);
  });

  test('pid 가 같아도 토큰이 다르면 지우지 않는다(한 프로세스가 둘을 알렸거나 pid 이름 공간이 다른 컨테이너)', async () => {
    const opts = options();
    const first = announcePlatform({ id: 'dev', version: '3.7.3', port: 18777 }, opts);
    expect(await first.written).toBe(true);
    // 먼저 것이 답하지 않으므로(nobody) 나중 것이 덮어쓴다
    const second = announcePlatform({ id: 'dev', version: '3.8.0', port: 18778 }, opts);
    expect(await second.written).toBe(true);
    first.close();
    expect(readAnnouncement('dev', opts.runDir)).toMatchObject({ port: 18778, pid: process.pid });
    second.close();
    expect(existsSync(fileOf(opts, 'dev'))).toBe(false);
  });

  test('깨진 파일은 지우지 않는다(내 것인지 알 수 없다)', async () => {
    const opts = options();
    const handle = announcePlatform({ id: 'dev', version: '3.7.3', port: 18777 }, opts);
    expect(await handle.written).toBe(true);
    writeFileSync(fileOf(opts, 'dev'), '{"id":"dev",', 'utf8');
    handle.close();
    expect(readFileSync(fileOf(opts, 'dev'), 'utf8')).toBe('{"id":"dev",');
  });
});
