import { JOB_KINDS } from '@api/research.ts';

import { api } from '../../lib/api.ts';
import { type RecordKind, useResource } from '../../lib/resource.ts';

const ALL_RECORDS: readonly RecordKind[] = [
  'project',
  'research-md',
  'stage',
  'positioning',
  'reference',
  'candidate',
  'comparison',
  'experiment',
  'finding',
  'todo',
];

/** 현황 한 장. 기록이나 작업이 바뀌면(실시간 알림) 다시 읽는다. 첫 화면, 결정 화면, 연구 일지, 실험 시도가 함께 읽는다. */
export function useOverview(projectId: number) {
  return useResource(`overview:${projectId}`, (signal) => api.projects.overview(projectId, signal), {
    projectId,
    kinds: ALL_RECORDS,
    jobKinds: JOB_KINDS,
    delay: 400,
  });
}
