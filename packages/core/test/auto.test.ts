import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { AutoLimit, MAX_DAILY, NO_LIMITS } from '../src/auto/limits.ts';
import { autoGate, paceFile, readPace, writePace } from '../src/auto/pace.ts';
import { inHours, stalled, validHours } from '../src/auto/rules.ts';

describe('플랫폼의 한도', () => {
  function limit() {
    const x = { saved: null as string | null, started: 0, at: new Date(2026, 0, 1, 12) };
    const auto = new AutoLimit({
      read: () => x.saved,
      write: (v) => {
        x.saved = v;
      },
      startedSince: (at) => (at.getHours() === 0 ? x.started : -1),
      unit: '편',
      now: () => x.at,
    });
    return Object.assign(x, { auto });
  }

  test('시간대 밖이거나 하루 한도를 채우면 막고, 정하지 않으면 막지 않는다', () => {
    const x = limit();
    x.started = 9;
    expect(x.auto.view()).toEqual({ ...NO_LIMITS, today: 9, hold: null });
    x.auto.save({ hours: { from: 22, to: 7 }, daily: 3 });
    expect([x.auto.hold(), x.auto.dailyHold()]).toEqual([
      '정해 둔 시간대(22시~7시)에 이어 갑니다.',
      '오늘 한도(3편)를 모두 채웠습니다. 내일 이어 갑니다.',
    ]);
    x.at = new Date(2026, 0, 1, 23);
    x.started = 2;
    expect(x.auto.hold()).toBeNull();
  });

  test('받을 수 없는 값은 저장하지 않고, 저장된 글이 깨졌으면 제한하지 않는다', () => {
    const x = limit();
    for (const bad of [
      null,
      { daily: 0 },
      { daily: MAX_DAILY + 1 },
      { daily: 1.5 },
      { hours: { from: 1 } },
      { hours: { from: 0, to: 24 } },
    ]) {
      expect(() => x.auto.save(bad)).toThrow();
    }
    expect(x.saved).toBeNull();
    x.saved = '{';
    expect(x.auto.limits()).toEqual(NO_LIMITS);
  });
});

describe('규칙', () => {
  test('시간대: 자정을 넘기는 것과 하루 종일', () => {
    const h = (hour: number) => new Date(2026, 0, 1, hour);
    expect([21, 22, 3, 7].map((x) => inHours({ from: 22, to: 7 }, h(x)))).toEqual([false, true, true, false]);
    expect([8, 9, 18].map((x) => inHours({ from: 9, to: 18 }, h(x)))).toEqual([false, true, false]);
    expect([inHours(null, h(3)), inHours({ from: 5, to: 5 }, h(3))]).toEqual([true, true]);
    expect([validHours({ from: 0, to: 23 }), validHours({ from: 0, to: 24 }), validHours({ from: 1.5, to: 2 })]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test('진전 없이 이어진 횟수', () => {
    const list = [
      { result: 'none', endedAt: 40 },
      { result: 'skip', endedAt: 30 },
      { result: undefined, endedAt: 25 },
      { result: 'none', endedAt: 20 },
      { result: 'progress', endedAt: 10 },
      { result: 'none', endedAt: 5 },
    ] as const;
    expect([stalled(list, 0), stalled(list, 20), stalled([], 0)]).toEqual([2, 1, 0]);
  });
});

describe('통합 화면의 배분', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
  const runDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'pace-'));
    dirs.push(dir);
    return dir;
  };
  const hold = { kind: 'usage', text: '오늘 치를 썼습니다.' } as const;

  test('자기 것만 읽고, 없으면 막지 않는다', async () => {
    const dir = runDir();
    expect(readPace('dev', dir)).toBeNull();
    expect(await writePace(dir, { dev: hold })).toBe(true);
    expect([readPace('dev', dir), readPace('video', dir)]).toEqual([hold, null]);
    expect(await writePace(join(dir, 'none'), {})).toBe(false);
  });

  test('쓴 프로세스가 끝났거나 PC 를 켜기 전의 것이면 막지 않는다', async () => {
    const dir = runDir();
    await writePace(dir, { dev: hold }, 1_000_000);
    const alive = () => true;
    expect(readPace('dev', dir, { alive, bootedAt: () => 1_000_000 })).toEqual(hold);
    expect(readPace('dev', dir, { alive, bootedAt: () => 2_000_000 })).toBeNull();
    expect(readPace('dev', dir, { alive: () => false, bootedAt: () => 0 })).toBeNull();
  });

  test('깨진 파일, 모르는 이유, 링크는 없는 것으로 본다', () => {
    const dir = runDir();
    const put = (text: string) => writeFileSync(paceFile(dir), text);
    const body = (holds: unknown) => JSON.stringify({ pid: process.pid, at: Date.now(), holds });
    for (const text of [
      '{',
      '[]',
      body(null),
      body({ dev: { kind: 'x', text: 'a' } }),
      body({ dev: { kind: 'usage' } }),
      'x'.repeat(5000),
    ]) {
      put(text);
      expect(readPace('dev', dir)).toBeNull();
    }
    rmSync(paceFile(dir));
    writeFileSync(join(dir, 'other'), body({ dev: hold }));
    // Windows 에서는 링크를 만드는 데 권한이 필요하고, 폴더의 권한을 보지 않는다
    if (process.platform !== 'win32') {
      symlinkSync(join(dir, 'other'), paceFile(dir));
      expect(readPace('dev', dir)).toBeNull();
      chmodSync(dir, 0o777);
      expect(readPace('dev', dir)).toBeNull();
    }
  });

  test('바뀔 때만 알리고, 찾기를 껐으면 보지 않는다', async () => {
    const dir = runDir();
    const gate = autoGate('dev', { enabled: true, runDir: dir }, 5);
    let changed = 0;
    const stop = gate.watch(() => changed++);
    await writePace(dir, { dev: hold });
    await Bun.sleep(60);
    expect([changed, gate.hold()]).toEqual([1, hold]);
    await writePace(dir, {});
    await Bun.sleep(60);
    stop();
    expect([changed, gate.hold()]).toEqual([2, null]);
    await writePace(dir, { dev: hold });
    expect(autoGate('dev', { enabled: false, runDir: dir }).hold()).toBeNull();
  });
});
