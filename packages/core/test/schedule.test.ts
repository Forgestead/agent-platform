import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from 'bun:test';

import { repeat } from '../src/platform/schedule.ts';

let out: Mock<typeof console.log>;
beforeEach(() => {
  out = spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => out.mockRestore());

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('주기 작업(repeat)', () => {
  test('앞 실행이 끝난 뒤에 다음을 건다(겹쳐 돌지 않는다)', async () => {
    let running = 0;
    let overlap = false;
    let runs = 0;
    const stop = repeat(
      '시험',
      async () => {
        running++;
        overlap ||= running > 1;
        await wait(15);
        running--;
        runs++;
      },
      { initialDelayMs: 0, delayMs: 1 },
    );
    await wait(120);
    stop();
    expect(runs).toBeGreaterThanOrEqual(2);
    expect(overlap).toBe(false);
  });

  test('던진 예외는 로그로만 남기고 계속 돈다', async () => {
    let runs = 0;
    const stop = repeat(
      '깨지는 작업',
      () => {
        runs++;
        throw new Error('일부러');
      },
      { initialDelayMs: 0, delayMs: 1 },
    );
    await wait(60);
    stop();
    expect(runs).toBeGreaterThanOrEqual(2);
    expect(out.mock.calls.map((c) => String(c[0])).some((l) => l.includes('ERROR 깨지는 작업 오류: Error: 일부러'))).toBe(true);
  });

  test('멈추면 더 돌지 않는다', async () => {
    let runs = 0;
    const stop = repeat('멈출 작업', () => void runs++, { initialDelayMs: 30, delayMs: 1 });
    stop();
    await wait(60);
    expect(runs).toBe(0);
  });
});
