import { describe, expect, test } from 'bun:test';

import type { JobEventView } from '@api/types.ts';

import { mergeEvents } from '../src/lib/job-events.ts';

const event = (id: number, message = `활동 ${id}`): JobEventView => ({
  id,
  jobId: 7,
  at: 1_000 + id,
  kind: 'TEXT',
  message,
  detail: null,
  toolUseId: null,
});

describe('작업 활동 합치기', () => {
  test('서랍을 연 뒤 응답 전에 실시간으로 받은 활동이 응답으로 덮이지 않는다', () => {
    // 응답(작업 기록)은 1~3, 그사이 실시간으로 4·5 가 먼저 왔다
    const live = [event(4), event(5)];
    const loaded = [event(1), event(2), event(3)];
    expect(mergeEvents(live, loaded).map((e) => e.id)).toEqual([1, 2, 3, 4, 5]);
  });

  test('겹친 활동은 하나로, id 순으로', () => {
    const merged = mergeEvents([event(3), event(1)], [event(2), event(3, '다시 온 3')]);
    expect(merged.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(merged).toHaveLength(3);
  });

  test('합칠 것이 없으면 그대로', () => {
    const list = [event(1), event(2)];
    expect(mergeEvents(list, [])).toEqual(list);
    expect(mergeEvents([], list)).toEqual(list);
  });
});
