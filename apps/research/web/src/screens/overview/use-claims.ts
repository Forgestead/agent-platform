import { api } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';

/** 방향 점검의 판단, 쉬운 이름, 결정할 질문. 첫 화면, 결정 화면, 연구 지도가 함께 읽는다. */
export function useClaimCheck(projectId: number) {
  return useResource(`claim-check:${projectId}`, (signal) => api.claimCheck(projectId, signal), {
    projectId,
    kinds: ['claim-check', 'comparison', 'reference', 'setup', 'h-task'],
    jobKinds: ['CLAIM_CHECK'],
    delay: 400,
  });
}

export function useApprovals(projectId: number) {
  return useResource(`h-approvals:${projectId}`, (signal) => api.harness.approvals(projectId, signal), {
    projectId,
    kinds: ['h-approval'],
  });
}
