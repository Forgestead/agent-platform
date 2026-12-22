import { expect, test } from 'bun:test';

import { isFinished, JOB_STATUSES } from '../src/jobs/schema.ts';
import { queueView } from '../src/jobs/views.ts';

test('끝난 상태는 DONE, FAILED, ABORTED', () => {
  expect(JOB_STATUSES.filter(isFinished)).toEqual(['DONE', 'FAILED', 'ABORTED']);
});

test('줄 상태의 시각은 밀리초로 바꾼다', () => {
  expect(queueView({ running: 3, queued: 2, pausedUntil: new Date(1000), pauseReason: '한도' })).toEqual({
    running: 3,
    queued: 2,
    pausedUntil: 1000,
    pauseReason: '한도',
  });
  expect(queueView({ running: null, queued: 0, pausedUntil: null, pauseReason: null }).pausedUntil).toBeNull();
});
