import type { AutoGate } from '@forgestead/agent-core/auto/pace.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

/** Claude 를 쓰지 않는 작업. 사용량과 순서로는 막지 않는다. */
const WITHOUT_CLAUDE: readonly string[] = ['RENDER', 'UPLOAD'];

export function usesClaude(kind: string): boolean {
  return !WITHOUT_CLAUDE.includes(kind);
}

/**
 * 통합 화면의 배분이 막는 작업인가. 앞 작업에 이어 자동으로 넣은 것(`input.auto`)만 줄에서 기다리게 한다. 사람이 누른 작업은
 * 막지 않는다. 강의는 노트에서 업로드까지 작업이 스스로 이어지므로, 작업과 작업 사이가 멈추는 자리다.
 */
export function heldByPace(pace: Pick<AutoGate, 'hold'>): (job: Job) => boolean {
  return (job) => {
    if ((job.input as { readonly auto?: unknown } | null)?.auto !== true) {
      return false;
    }
    const hold = pace.hold();
    return hold !== null && (hold.kind === 'paused' || usesClaude(job.kind));
  };
}
