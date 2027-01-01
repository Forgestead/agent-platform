import type { JobView } from '@api/types.ts';
import { describe, expect, test } from 'bun:test';

import { drawerJobs, runningJobFor } from '../src/shell/drawer-jobs.ts';

const job = (id: number, projectId: number, status: JobView['status'] = 'DONE'): JobView => ({
  id,
  projectId,
  kind: 'MATERIAL',
  stage: null,
  episodeId: null,
  title: `작업 ${id}`,
  status,
  error: null,
  result: null,
  createdAt: id,
  startedAt: null,
  finishedAt: null,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 },
  costUsd: null,
});

describe('활동 서랍 목록', () => {
  test('모든 프로젝트를 보이되 지금 프로젝트의 작업을 위로, 묶음 안에서는 새것부터', () => {
    const all = [job(5, 2), job(4, 1), job(3, 2), job(2, 1)];
    expect(drawerJobs([all], 1).map((j) => j.id)).toEqual([4, 2, 5, 3]);
  });

  test('보드(프로젝트 없음)에서는 새것부터', () => {
    expect(drawerJobs([[job(1, 1), job(3, 2), job(2, 1)]], null).map((j) => j.id)).toEqual([3, 2, 1]);
  });

  test('모든 프로젝트 목록과 이 프로젝트 목록을 합치고 같은 작업은 한 번만 보인다', () => {
    const all = [job(9, 2), job(8, 1)];
    const mine = [job(8, 1), job(1, 1)];
    expect(drawerJobs([all, mine], 1).map((j) => j.id)).toEqual([8, 1, 9]);
  });
});

describe('고를 도는 작업', () => {
  test('지금 프로젝트의 도는 작업이 먼저', () => {
    const jobs = [job(7, 2, 'RUNNING'), job(6, 1, 'RUNNING'), job(5, 1, 'QUEUED')];
    expect(runningJobFor(jobs, 1)?.id).toBe(6);
  });

  test('지금 프로젝트에 없으면 다른 프로젝트의 도는 작업', () => {
    const jobs = [job(7, 2, 'RUNNING'), job(5, 1, 'QUEUED')];
    expect(runningJobFor(jobs, 1)?.id).toBe(7);
    expect(runningJobFor(jobs, null)?.id).toBe(7);
  });

  test('도는 작업이 없으면 null', () => {
    expect(runningJobFor([job(5, 1, 'QUEUED'), job(4, 1)], 1)).toBeNull();
  });
});
