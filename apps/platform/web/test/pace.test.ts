import { expect, test } from 'bun:test';

import { choices, limited, raise, resting } from '../src/lib/pace.ts';

const rules = { paused: false, fiveHour: null, daily: null, order: null };

test('순서를 한 칸 올리고, 맨 앞은 그대로 둔다', () => {
  expect(raise(['dev', 'research', 'video'], 'video')).toEqual(['dev', 'video', 'research']);
  expect(raise(['dev', 'research', 'video'], 'dev')).toEqual(['dev', 'research', 'video']);
});

test('목록에 없는 저장된 값도 보인다', () => {
  expect(choices([50, 60], 55)).toEqual([50, 55, 60]);
  expect(choices([50, 60], null)).toEqual([50, 60]);
});

test('같은 이유로 쉬는 플랫폼을 묶는다', () => {
  const order = { kind: 'order', text: '앞선 작업' } as const;
  expect(resting({ rules, holds: { video: order, research: order }, today: null })).toEqual([
    { ids: ['research', 'video'], text: '앞선 작업' },
  ]);
  expect([limited(rules), limited({ ...rules, daily: 10 })]).toEqual([false, true]);
});
