import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { ensureEnvFile, ENV_FILE } from '../src/boot/env-file.ts';
import { type Exit, fatal, listenOrExit, openOrExit } from '../src/boot/startup.ts';
import { listen } from '../src/http/listen.ts';
import { isWindows } from '../src/platform/os.ts';

const root = mkdtempSync(join(tmpdir(), 'agent-core-boot-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** 끝내는 대신 코드를 던지는 `exit`(시험이 끝난 코드를 본다). */
class Exited extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}
const exit: Exit = (code) => {
  throw new Exited(code);
};

function exitCodeOf(run: () => unknown): number | null {
  try {
    run();
    return null;
  } catch (e) {
    if (e instanceof Exited) {
      return e.code;
    }
    throw e;
  }
}

describe('.env 틀(ensureEnvFile)', () => {
  const TEMPLATE = '# 틀\nAPP_PORT=\n';

  test('없으면 틀로 만들고(600), 있으면 건드리지 않는다', () => {
    const home = mkdtempSync(join(root, 'env-'));
    expect(ensureEnvFile(home, TEMPLATE)).toBe(true);
    const file = join(home, ENV_FILE);
    expect(readFileSync(file, 'utf8')).toBe(TEMPLATE);
    if (!isWindows()) {
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    writeFileSync(file, 'APP_PORT=1\n', 'utf8');
    expect(ensureEnvFile(home, TEMPLATE)).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe('APP_PORT=1\n');
  });

  test('파일 이름을 바꿀 수 있다', () => {
    const home = mkdtempSync(join(root, 'name-'));
    expect(ensureEnvFile(home, TEMPLATE, 'app.env')).toBe(true);
    expect(readFileSync(join(home, 'app.env'), 'utf8')).toBe(TEMPLATE);
  });

  test('만들지 못해도 던지지 않는다', () => {
    expect(ensureEnvFile(join(root, 'no-such-folder'), TEMPLATE)).toBe(false);
  });
});

describe('기동 부품', () => {
  test('fatal: 어떤 값이든 1 로 끝낸다', () => {
    expect(exitCodeOf(() => fatal('처리되지 않은 예외', new Error('터짐'), exit))).toBe(1);
    expect(exitCodeOf(() => fatal('처리되지 않은 거부', 'glyph', exit))).toBe(1);
    const noStack = new Error('스택 없음');
    noStack.stack = undefined;
    expect(exitCodeOf(() => fatal('처리되지 않은 예외', noStack, exit))).toBe(1);
  });

  test('listenOrExit: 포트를 잡고, 처리기와 본문 상한을 넘긴다', async () => {
    const listener = listenOrExit(0, { handler: () => new Response('ok'), maxRequestBodySize: 1024, exit });
    try {
      const url = `http://127.0.0.1:${listener.port}/`;
      expect(await (await fetch(url)).text()).toBe('ok');
      expect((await fetch(url, { method: 'POST', body: new Uint8Array(4096) })).status).toBe(413);
    } finally {
      await listener.server.stop(true);
    }
  });

  test('listenOrExit: 이미 쓰는 포트면 1 로 끝낸다', async () => {
    const first = listen(0);
    try {
      expect(exitCodeOf(() => listenOrExit(first.port, { inUseHint: '실행 중인 것을 끄세요.', exit }))).toBe(1);
    } finally {
      await first.server.stop(true);
    }
  });

  test('listenOrExit: 포트 말고 다른 오류는 그대로 던진다', () => {
    expect(() => listenOrExit(0, { maxRequestBodySize: -1, exit })).toThrow(RangeError);
  });

  test('openOrExit: 연 것을 돌려주고, 열지 못하면 1 로 끝낸다', () => {
    expect(openOrExit(() => 'db', exit)).toBe('db');
    expect(
      exitCodeOf(() =>
        openOrExit(() => {
          throw new Error('잠김');
        }, exit),
      ),
    ).toBe(1);
  });
});
