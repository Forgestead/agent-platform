import { expect, test } from 'bun:test';

import { JobEvents } from '@forgestead/agent-core/jobs/events.ts';
import { JobQueue } from '@forgestead/agent-core/jobs/queue.ts';
import { JobStore } from '@forgestead/agent-core/jobs/store.ts';

import { openResearchMemoryDatabase } from '../src/db/open.ts';

// core 0.2.0: 한도 멈춤이 job_queue_pause 에 남아 다시 띄워도 이어진다. 이 제품의 마이그레이션이 그 표를 만드는지 본다
test('한도 멈춤은 같은 DB 위에 새로 만든 작업 줄(재시작)에서도 이어진다', async () => {
  const database = openResearchMemoryDatabase();
  try {
    const until = new Date(Date.now() + 60_000);
    const first = new JobQueue(new JobStore(database.db), new JobEvents());
    first.pause(until, '한도');
    await first.close();
    const next = new JobQueue(new JobStore(database.db), new JobEvents());
    next.start();
    expect(next.status()).toMatchObject({ pausedUntil: until, pauseReason: '한도' });
    await next.close();
  } finally {
    database.close();
  }
});
