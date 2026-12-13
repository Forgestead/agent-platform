import type { JobView } from '@api/types.ts';

/**
 * 활동 서랍의 작업 목록과 고를 작업. 상단 작업 줄 단추가 모든 프로젝트를 세므로 서랍도 늘 모든 프로젝트를 보이고,
 * 지금 보는 프로젝트의 작업을 위로 올린다(각 묶음 안에서는 새것부터).
 */
export function drawerJobs(lists: readonly (readonly JobView[])[], projectId: number | null): JobView[] {
  const byId = new Map<number, JobView>();
  for (const list of lists) {
    for (const job of list) {
      byId.set(job.id, job);
    }
  }
  const here = (j: JobView) => (projectId !== null && j.projectId === projectId ? 0 : 1);
  return [...byId.values()].sort((a, b) => here(a) - here(b) || b.id - a.id);
}

/** 단추를 누르거나 서랍을 열 때 고를 도는 작업: 지금 프로젝트의 것, 없으면 다른 프로젝트의 것, 없으면 null. */
export function runningJobFor(jobs: readonly JobView[], projectId: number | null): JobView | null {
  const running = jobs.filter((j) => j.status === 'RUNNING');
  return running.find((j) => j.projectId === projectId) ?? running[0] ?? null;
}
