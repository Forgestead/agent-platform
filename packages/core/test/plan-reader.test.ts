import { tmpdir } from 'node:os';

import { expect, test } from 'bun:test';

import { KnownPlan, PlanReader } from '../src/usage/plan-reader.ts';

// 구독 API 와 실패 글, 저장해 둔 값은 dev 의 `usage-service.test.ts` 가 이 부품으로 확인한다
const NOWHERE = `${tmpdir()}/agent-core-no-such-home`;
const START = Date.parse('2026-12-23T00:00:00Z');
const answer = { five_hour: { utilization: 25, resets_at: '2026-12-23T04:00:00Z' }, seven_day: { utilization: 50, resets_at: null } };

test('로그인 파일이 없으면 Claude Code 에게 묻고, 3분 안에는 다시 묻지 않는다', async () => {
  let now = START;
  let asked = 0;
  const claudeLimits = async () => {
    asked++;
    return answer;
  };
  const reader = new PlanReader({ home: NOWHERE, claudeLimits, now: () => now, timeZone: 'UTC' });
  expect(await reader.read()).toMatchObject({ fiveHour: { percent: 25, resetsAtText: '12/23 04:00' }, sevenDay: { percent: 50 } });
  now += 170_000;
  await reader.read();
  expect(asked).toBe(1);
  now += 20_000;
  await reader.read();
  expect(asked).toBe(2);
});

test('아무도 모르면 null 이고, 다음 물음은 10분 쉰다', async () => {
  let now = START;
  let asked = 0;
  const reader = new PlanReader({ home: NOWHERE, claudeLimits: async () => void asked++, now: () => now });
  expect(await reader.read()).toBeNull();
  expect(reader.error()).toContain('Claude Code');
  now += 590_000;
  await reader.read();
  expect(asked).toBe(1);
  now += 20_000;
  await reader.read();
  expect(asked).toBe(2);
});

test('마지막에 알던 값: 기다리지 않고 주고, 창이 지나면 버린다', async () => {
  let now = START;
  const reader = new PlanReader({ home: NOWHERE, claudeLimits: async () => answer, now: () => now });
  const known = new KnownPlan(
    () => reader.read(),
    () => now,
  );
  expect(known.get()).toBeNull();
  await Bun.sleep(20);
  expect(known.get()?.fiveHour.percent).toBe(25);
  now += 5 * 3_600_000;
  expect(known.get()).toBeNull();
});
