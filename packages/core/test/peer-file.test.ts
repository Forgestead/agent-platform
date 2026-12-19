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
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { cleanEnv } from '../src/platform/child-env.ts';
import { peerUrl, pidAlive, readAnnouncement, RENAME_RETRIES, runDirUsable, writeFileAtomic } from '../src/platform/peer-file.ts';

// 실제 `~/.forgestead` 는 건드리지 않는다. 시험마다 임시 폴더 아래의 새 폴더를 쓴다.
const root = mkdtempSync(join(tmpdir(), 'agent-core-peer-file-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const POSIX = process.platform !== 'win32';

let seq = 0;
/** 내 것이고 남이 쓸 수 없는 새 폴더(umask 와 무관하게 0700). */
function freshDir(): string {
  seq += 1;
  const dir = join(root, `run-${seq}`);
  mkdirSync(dir, { mode: 0o700 });
  return dir;
}

const good = {
  id: 'research' as const,
  name: 'Research Agent',
  version: '0.2.0',
  url: 'http://127.0.0.1:18780/',
  pid: 4242,
  startedAt: '2026-12-13T00:00:00.000Z',
  token: '0123456789abcdef0123456789abcdef',
};

function planted(text: string): string {
  const dir = freshDir();
  writeFileSync(join(dir, 'research.json'), text, 'utf8');
  return dir;
}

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

describe('알림 파일 읽기', () => {
  test('폴더나 파일이 없으면 null', () => {
    expect(readAnnouncement('research', join(root, 'missing'))).toBeNull();
    expect(readAnnouncement('research', freshDir())).toBeNull();
  });

  test('온전한 파일은 읽는다(포트는 주소에서 꺼낸다)', () => {
    expect(readAnnouncement('research', planted(JSON.stringify({ ...good, proof: 'hmac-sha256' })))).toEqual({
      ...good,
      port: 18780,
      proof: true,
    });
  });

  test('증명 표시: proof 칸이 있으면 값과 무관하게 true, 없으면 false(0.1.2 가 쓴 파일)', () => {
    // 모르는 값이어도 true 다. 찾는 쪽이 증명 없는 답을 받지 않는 쪽으로 기운다
    for (const proof of ['hmac-sha256', 'hmac-sha512', '', null, 1, {}]) {
      expect(readAnnouncement('research', planted(JSON.stringify({ ...good, proof })))?.proof, JSON.stringify(proof)).toBe(true);
    }
    expect(readAnnouncement('research', planted(JSON.stringify(good)))?.proof).toBe(false);
  });

  test('표에 없는 id 는 던진다', () => {
    expect(() => readAnnouncement('music' as 'dev', freshDir())).toThrow('알 수 없는 플랫폼');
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
    ['pid 가 0', JSON.stringify({ ...good, pid: 0 })],
    ['pid 가 음수', JSON.stringify({ ...good, pid: -1 })],
    ['pid 가 정수가 아님', JSON.stringify({ ...good, pid: 42.5 })],
    ['pid 가 너무 큼', JSON.stringify({ ...good, pid: 2 ** 31 })],
    ['너무 큰 파일', JSON.stringify({ ...good, pad: 'x'.repeat(5000) })],
  ])('버린다: %s', (_name, text) => {
    expect(readAnnouncement('research', planted(text))).toBeNull();
  });

  test('상한(4096바이트)까지는 읽고 한 바이트 넘으면 버린다', () => {
    const base = JSON.stringify({ ...good, pad: '' });
    const fit = JSON.stringify({ ...good, pad: 'x'.repeat(4096 - base.length) });
    expect(fit).toHaveLength(4096);
    expect(readAnnouncement('research', planted(fit))).not.toBeNull();
    expect(readAnnouncement('research', planted(`${fit} `))).toBeNull();
  });

  test('파일이 아니면(폴더) 버린다', () => {
    const dir = freshDir();
    mkdirSync(join(dir, 'research.json'));
    expect(readAnnouncement('research', dir)).toBeNull();
  });

  test('꼴이 맞지 않는 이름, 버전, 시각, 토큰은 내보내지 않는다(심은 글이 화면에 나가지 않게)', () => {
    const bad = '<img src=x onerror=alert(1)>';
    const read = readAnnouncement(
      'research',
      planted(JSON.stringify({ ...good, name: bad, version: 'v'.repeat(200), startedAt: bad, token: bad })),
    );
    expect(read).toEqual({ ...good, port: 18780, name: 'Research Agent', version: null, startedAt: null, token: null, proof: false });
    const other = readAnnouncement('research', planted(JSON.stringify({ ...good, startedAt: '2026-12-13 00:00', token: 'ABCDEF' })));
    expect(other).toMatchObject({ startedAt: null, token: null });
  });

  test.skipIf(!POSIX)('링크는 따라가지 않는다(가리키는 곳이 온전한 알림이어도)', () => {
    const elsewhere = join(planted(JSON.stringify(good)), 'research.json');
    const dir = freshDir();
    symlinkSync(elsewhere, join(dir, 'research.json'));
    expect(readAnnouncement('research', dir)).toBeNull();
  });

  test.skipIf(!POSIX)('이름 붙은 파이프는 읽지 않는다(멈추지 않는다)', () => {
    const dir = freshDir();
    const made = Bun.spawnSync(['mkfifo', join(dir, 'research.json')], { env: cleanEnv() });
    expect(made.exitCode).toBe(0);
    expect(lstatSync(join(dir, 'research.json')).isFIFO()).toBe(true);
    const began = performance.now();
    expect(readAnnouncement('research', dir)).toBeNull();
    expect(performance.now() - began).toBeLessThan(1000);
  });
});

describe('알림 폴더 확인', () => {
  test('없으면 false, 내 것이고 남이 쓸 수 없는 폴더면 true', () => {
    expect(runDirUsable(join(root, 'missing'))).toBe(false);
    expect(runDirUsable(freshDir())).toBe(true);
  });

  test('폴더가 아니면 false', () => {
    const file = join(freshDir(), 'file');
    writeFileSync(file, 'x', 'utf8');
    expect(runDirUsable(file)).toBe(false);
  });

  test.skipIf(!POSIX)('링크로 만든 폴더는 받지 않는다. 그 폴더의 알림도 읽지 않는다', () => {
    const real = planted(JSON.stringify(good));
    const link = join(freshDir(), 'run');
    symlinkSync(real, link);
    expect(runDirUsable(link)).toBe(false);
    expect(readAnnouncement('research', link)).toBeNull();
    expect(readAnnouncement('research', real)).not.toBeNull();
  });

  test.skipIf(!POSIX).each([
    ['남이 쓸 수 있는', 0o707],
    ['그룹이 쓸 수 있는', 0o770],
    ['모두가 쓸 수 있는', 0o777],
  ])('%s 폴더는 받지 않는다. 그 폴더의 알림도 읽지 않는다', (_name, mode) => {
    const dir = planted(JSON.stringify(good));
    chmodSync(dir, mode);
    expect(runDirUsable(dir)).toBe(false);
    expect(readAnnouncement('research', dir)).toBeNull();
    chmodSync(dir, 0o755);
    expect(runDirUsable(dir)).toBe(true);
    expect(readAnnouncement('research', dir)).not.toBeNull();
  });
});

describe('pid 가 살아 있는지', () => {
  test('이 프로세스는 살아 있고, 끝난 자식은 죽었다', async () => {
    expect(pidAlive(process.pid)).toBe(true);
    const child = Bun.spawn([process.execPath, '--version'], { env: cleanEnv(), stdout: 'ignore', stderr: 'ignore' });
    await child.exited;
    expect(pidAlive(child.pid)).toBe(false);
  });

  test('pid 가 될 수 없는 값은 죽은 것으로 본다(0 과 음수로 신호를 보내지 않는다)', () => {
    for (const pid of [0, -1, -process.pid, 1.5, Number.NaN, 2 ** 31, 0x7fffffff]) {
      expect(pidAlive(pid)).toBe(false);
    }
  });
});

describe('임시 파일로 쓰고 이름 바꾸기', () => {
  test('쓴 뒤 임시 파일을 남기지 않는다. 있던 파일은 바꾼다', async () => {
    const dir = freshDir();
    const file = join(dir, 'dev.json');
    await writeFileAtomic(file, '처음');
    await writeFileAtomic(file, '다음');
    expect(readFileSync(file, 'utf8')).toBe('다음');
    expect(readdirSync(dir)).toEqual(['dev.json']);
  });

  test.skipIf(!POSIX)('파일은 0600 으로 만든다', async () => {
    const file = join(freshDir(), 'dev.json');
    await writeFileAtomic(file, 'x');
    expect(lstatSync(file).mode & 0o777).toBe(0o600);
  });

  test('임시 이름은 부를 때마다 다르다', async () => {
    const dir = freshDir();
    const seen: string[] = [];
    const rename = (from: string): void => {
      seen.push(from);
      throw Object.assign(new Error('디스크 오류'), { code: 'EIO' });
    };
    await expect(writeFileAtomic(join(dir, 'dev.json'), 'x', { rename })).rejects.toThrow('디스크 오류');
    await expect(writeFileAtomic(join(dir, 'dev.json'), 'x', { rename })).rejects.toThrow('디스크 오류');
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
    expect(seen[0]).toMatch(/dev\.json\.[0-9a-f]{16}\.tmp$/);
    // 실패하면 임시 파일을 지운다
    expect(readdirSync(dir)).toEqual([]);
  });

  test.skipIf(!POSIX)('임시 이름 자리에 심어 둔 링크를 따라가 쓰지 않는다(링크를 지우고 새로 만든다)', async () => {
    const dir = freshDir();
    const victim = join(freshDir(), 'victim.txt');
    writeFileSync(victim, '건드리면 안 되는 파일', 'utf8');
    symlinkSync(victim, join(dir, 'dev.json.fixed.tmp'));
    await writeFileAtomic(join(dir, 'dev.json'), '알림', { suffix: () => 'fixed' });
    expect(readFileSync(victim, 'utf8')).toBe('건드리면 안 되는 파일');
    expect(lstatSync(join(dir, 'dev.json')).isFile()).toBe(true);
    expect(readFileSync(join(dir, 'dev.json'), 'utf8')).toBe('알림');
    expect(readdirSync(dir)).toEqual(['dev.json']);
  });

  test('임시 이름 자리에 파일이 있으면 지우고 한 번 다시 한다', async () => {
    const dir = freshDir();
    writeFileSync(join(dir, 'dev.json.fixed.tmp'), '앞 실행이 남긴 것', 'utf8');
    await writeFileAtomic(join(dir, 'dev.json'), '알림', { suffix: () => 'fixed' });
    expect(readFileSync(join(dir, 'dev.json'), 'utf8')).toBe('알림');
    expect(readdirSync(dir)).toEqual(['dev.json']);
  });

  test.each(['EPERM', 'EBUSY', 'EACCES'])('이름 바꾸기가 %s 로 실패하면 잠깐 뒤 다시 한다', async (code) => {
    const dir = freshDir();
    const file = join(dir, 'dev.json');
    let calls = 0;
    const rename = (from: string, to: string): void => {
      calls += 1;
      if (calls <= 2) {
        throw Object.assign(new Error('잠김'), { code });
      }
      writeFileSync(to, readFileSync(from, 'utf8'), 'utf8');
      rmSync(from);
    };
    await writeFileAtomic(file, '알림', { rename, retryMs: 1 });
    expect(calls).toBe(3);
    expect(readFileSync(file, 'utf8')).toBe('알림');
  });

  test('계속 잠겨 있으면 그만두고 던진다(임시 파일은 지운다)', async () => {
    const dir = freshDir();
    let calls = 0;
    const rename = (): void => {
      calls += 1;
      throw Object.assign(new Error('잠김'), { code: 'EBUSY' });
    };
    await expect(writeFileAtomic(join(dir, 'dev.json'), '알림', { rename, retryMs: 1 })).rejects.toThrow('잠김');
    expect(calls).toBe(RENAME_RETRIES + 1);
    expect(existsSync(join(dir, 'dev.json'))).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });

  test('폴더가 없으면 던진다', async () => {
    await expect(writeFileAtomic(join(root, 'missing', 'dev.json'), 'x')).rejects.toThrow();
  });
});
