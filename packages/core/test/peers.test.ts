import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { PLATFORMS } from '../src/api/peers.ts';
import {
  type PeerOptions,
  announcePlatform,
  defaultRunDir,
  peerOptionsFromEnv,
  peerUrl,
  platformIdentity,
  readAnnouncement,
} from '../src/platform/peers.ts';

// 실제 `~/.forgestead` 는 건드리지 않는다. 시험마다 임시 폴더 아래의 새 폴더를 쓴다.
const root = mkdtempSync(join(tmpdir(), 'agent-core-peers-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let seq = 0;
function options(extra: Partial<PeerOptions> = {}): PeerOptions {
  seq += 1;
  return { runDir: join(root, `run-${seq}`, 'nested'), enabled: true, ...extra };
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

  test('표에 없는 id 는 던진다', () => {
    expect(() => platformIdentity({ id: 'music' as 'dev', version: '1', port: 1 })).toThrow('알 수 없는 플랫폼');
  });
});

describe('환경에서 옵션 만들기', () => {
  test('기본 폴더는 홈의 .forgestead/run 이고 켜져 있다', () => {
    expect(defaultRunDir('/home/u')).toBe(join('/home/u', '.forgestead', 'run'));
    expect(peerOptionsFromEnv({}, '/home/u')).toEqual({ runDir: join('/home/u', '.forgestead', 'run'), enabled: true });
  });

  test('FORGESTEAD_RUN_DIR 로 폴더를 바꾼다(빈 값은 기본, 상대 경로는 절대 경로로)', () => {
    const dir = join(root, 'custom');
    expect(peerOptionsFromEnv({ FORGESTEAD_RUN_DIR: dir }, '/home/u').runDir).toBe(dir);
    expect(peerOptionsFromEnv({ FORGESTEAD_RUN_DIR: '  ' }, '/home/u').runDir).toBe(join('/home/u', '.forgestead', 'run'));
    expect(peerOptionsFromEnv({ FORGESTEAD_RUN_DIR: 'rel/run' }, '/home/u').runDir).toBe(resolve('rel/run'));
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

describe('주소 검사', () => {
  test('http://127.0.0.1:<포트>/ 꼴만 받는다', () => {
    expect(peerUrl('http://127.0.0.1:8780/')).toBe('http://127.0.0.1:8780/');
    expect(peerUrl('http://127.0.0.1:1/')).toBe('http://127.0.0.1:1/');
    expect(peerUrl('http://127.0.0.1:65535/')).toBe('http://127.0.0.1:65535/');
  });

  test.each([
    ['바깥 호스트', 'http://example.com:8780/'],
    ['바깥 주소', 'http://10.0.0.5:8780/'],
    ['https', 'https://127.0.0.1:8780/'],
    ['localhost', 'http://localhost:8780/'],
    ['IPv6 루프백', 'http://[::1]:8780/'],
    ['줄여 쓴 루프백', 'http://127.1:8780/'],
    ['숫자 하나로 쓴 루프백', 'http://2130706433:8780/'],
    ['다른 루프백 주소', 'http://127.0.0.2:8780/'],
    ['자격 증명', 'http://user:pw@127.0.0.1:8780/'],
    ['호스트처럼 보이는 자격 증명', 'http://127.0.0.1:8780@example.com/'],
    ['다른 경로', 'http://127.0.0.1:8780/admin'],
    ['경로 없음', 'http://127.0.0.1:8780'],
    ['질의', 'http://127.0.0.1:8780/?next=http://example.com'],
    ['조각', 'http://127.0.0.1:8780/#x'],
    ['포트 없음', 'http://127.0.0.1/'],
    ['포트 0', 'http://127.0.0.1:0/'],
    ['포트 범위 밖', 'http://127.0.0.1:65536/'],
    ['포트 여섯 자리', 'http://127.0.0.1:100000/'],
    ['0 으로 시작하는 포트', 'http://127.0.0.1:08780/'],
    ['포트에 글자', 'http://127.0.0.1:87a0/'],
    ['대문자 스킴', 'HTTP://127.0.0.1:8780/'],
    ['앞 공백', ' http://127.0.0.1:8780/'],
    ['뒤 줄바꿈', 'http://127.0.0.1:8780/\n'],
    ['역슬래시', 'http://127.0.0.1:8780\\@example.com/'],
    ['javascript', 'javascript:alert(1)'],
    ['빈 글', ''],
  ])('거부: %s', (_name, url) => {
    expect(peerUrl(url)).toBeNull();
  });

  test('글이 아닌 값은 거부한다', () => {
    for (const value of [null, undefined, 8780, {}, ['http://127.0.0.1:8780/']]) {
      expect(peerUrl(value)).toBeNull();
    }
  });
});

describe('알림 파일', () => {
  test('뜰 때 <runDir>/<id>.json 을 쓴다(폴더가 없으면 만든다, 임시 파일을 남기지 않는다)', () => {
    const opts = options();
    const before = Date.now();
    const handle = announcePlatform({ id: 'research', version: '0.2.0', port: 18780 }, opts);
    try {
      expect(readdirSync(opts.runDir)).toEqual(['research.json']);
      const written = JSON.parse(readFileSync(join(opts.runDir, 'research.json'), 'utf8')) as Record<string, unknown>;
      expect(written).toMatchObject({
        id: 'research',
        name: 'Research Agent',
        version: '0.2.0',
        url: 'http://127.0.0.1:18780/',
        pid: process.pid,
      });
      expect(Object.keys(written).sort()).toEqual(['id', 'name', 'pid', 'startedAt', 'url', 'version']);
      const startedAt = Date.parse(written.startedAt as string);
      expect(startedAt).toBeGreaterThanOrEqual(before);
      expect(startedAt).toBeLessThanOrEqual(Date.now());
      expect(readAnnouncement('research', opts.runDir)).toMatchObject({ id: 'research', url: 'http://127.0.0.1:18780/', pid: process.pid });
    } finally {
      handle.close();
    }
  });

  test('끝날 때 지운다. 두 번 불러도 된다', () => {
    const opts = options();
    const handle = announcePlatform({ id: 'video', version: '0.2.0', port: 18790 }, opts);
    expect(existsSync(join(opts.runDir, 'video.json'))).toBe(true);
    handle.close();
    expect(existsSync(join(opts.runDir, 'video.json'))).toBe(false);
    handle.close();
    expect(readdirSync(opts.runDir)).toEqual([]);
  });

  test('앞 실행이 남긴 파일은 덮어쓴다', () => {
    const opts = options();
    announcePlatform({ id: 'dev', version: '3.7.3', port: 18777 }, opts);
    const handle = announcePlatform({ id: 'dev', version: '3.8.0', port: 18778 }, opts);
    try {
      expect(readAnnouncement('dev', opts.runDir)).toMatchObject({ version: '3.8.0', url: 'http://127.0.0.1:18778/' });
      expect(readdirSync(opts.runDir)).toEqual(['dev.json']);
    } finally {
      handle.close();
    }
  });

  test('파일의 pid 가 남의 것이면 지우지 않는다(나중에 뜬 같은 제품의 알림)', () => {
    const opts = options();
    const file = join(opts.runDir, 'dev.json');
    const handle = announcePlatform({ id: 'dev', version: '3.7.3', port: 18777 }, opts);
    const other = { ...(JSON.parse(readFileSync(file, 'utf8')) as object), pid: process.pid + 1, url: 'http://127.0.0.1:18779/' };
    writeFileSync(file, JSON.stringify(other), 'utf8');
    handle.close();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(other);
  });

  test('깨진 파일은 지우지 않는다(내 것인지 알 수 없다)', () => {
    const opts = options();
    const file = join(opts.runDir, 'dev.json');
    const handle = announcePlatform({ id: 'dev', version: '3.7.3', port: 18777 }, opts);
    writeFileSync(file, '{"id":"dev",', 'utf8');
    handle.close();
    expect(readFileSync(file, 'utf8')).toBe('{"id":"dev",');
  });

  test('꺼져 있으면 폴더도 파일도 만들지 않는다', () => {
    const opts = options({ enabled: false });
    const handle = announcePlatform({ id: 'dev', version: '3.7.3', port: 18777 }, opts);
    expect(existsSync(opts.runDir)).toBe(false);
    handle.close();
    expect(existsSync(opts.runDir)).toBe(false);
  });

  test('쓰지 못해도 던지지 않는다(제품 기동을 막지 않는다)', () => {
    const blocker = join(root, 'blocker');
    writeFileSync(blocker, '폴더가 아니다', 'utf8');
    const handle = announcePlatform({ id: 'dev', version: '3.7.3', port: 18777 }, { runDir: join(blocker, 'run'), enabled: true });
    handle.close();
    expect(readFileSync(blocker, 'utf8')).toBe('폴더가 아니다');
  });

  test('포트가 1~65535 정수가 아니면 던진다', () => {
    const opts = options();
    for (const port of [0, -1, 65536, 8777.5, Number.NaN]) {
      expect(() => announcePlatform({ id: 'dev', version: '3.7.3', port }, opts)).toThrow(RangeError);
    }
    expect(existsSync(opts.runDir)).toBe(false);
  });
});

describe('알림 파일 읽기', () => {
  function planted(text: string): string {
    const opts = options();
    announcePlatform({ id: 'dev', version: '1', port: 18777 }, opts).close();
    writeFileSync(join(opts.runDir, 'research.json'), text, 'utf8');
    return opts.runDir;
  }
  const good = { id: 'research' as const, name: 'Research Agent', version: '0.2.0', url: 'http://127.0.0.1:18780/', pid: 4242, startedAt: '2026-12-13T00:00:00.000Z' };

  test('없으면 null', () => {
    expect(readAnnouncement('research', options().runDir)).toBeNull();
  });

  test('온전한 파일은 읽는다', () => {
    expect(readAnnouncement('research', planted(JSON.stringify(good)))).toEqual({ ...good, port: 18780 });
  });

  test.each([
    ['깨진 JSON', '{"id":"research"'],
    ['빈 파일', ''],
    ['객체가 아님', '"http://127.0.0.1:18780/"'],
    ['null', 'null'],
    ['배열', '[]'],
    ['다른 제품의 id', JSON.stringify({ ...good, id: 'video' })],
    ['바깥 주소', JSON.stringify({ ...good, url: 'http://example.com:18780/' })],
    ['주소 없음', JSON.stringify({ ...good, url: undefined })],
    ['pid 가 숫자가 아님', JSON.stringify({ ...good, pid: '4242' })],
    ['너무 큰 파일', JSON.stringify({ ...good, pad: 'x'.repeat(5000) })],
  ])('버린다: %s', (_name, text) => {
    expect(readAnnouncement('research', planted(text))).toBeNull();
  });

  test('파일이 아니면(폴더) 버린다', () => {
    const opts = options();
    announcePlatform({ id: 'dev', version: '1', port: 18777 }, { ...opts, runDir: join(opts.runDir, 'research.json') }).close();
    expect(readAnnouncement('research', opts.runDir)).toBeNull();
  });

  test('이름과 버전이 이상하면 표의 이름과 null 로 바꾼다(심은 글이 화면에 나가지 않게)', () => {
    const read = readAnnouncement('research', planted(JSON.stringify({ ...good, name: '<b>가짜</b>', version: 'v'.repeat(200) })));
    expect(read).toMatchObject({ name: 'Research Agent', version: null });
  });
});
