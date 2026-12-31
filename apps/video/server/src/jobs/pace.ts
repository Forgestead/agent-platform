import type { AutoLimit } from '@forgestead/agent-core/auto/limits.ts';
import type { AutoGate } from '@forgestead/agent-core/auto/pace.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

/** Claude 를 쓰지 않는 작업. 사용량과 순서로는 막지 않는다. */
const WITHOUT_CLAUDE: readonly string[] = ['RENDER', 'UPLOAD'];

export function usesClaude(kind: string): boolean {
  return !WITHOUT_CLAUDE.includes(kind);
}

type AutoInput = { readonly auto?: unknown; readonly fix?: unknown; readonly repair?: unknown } | null;

/** 편 하나를 새로 쓰는 작업인가. 하루 한도가 세는 것이다(지적을 반영해 다시 쓰는 것은 세지 않는다). */
export function writesEpisode(job: Pick<Job, 'kind' | 'input'>): boolean {
  const input = job.input as AutoInput;
  return job.kind === 'EPISODE' && input?.fix === undefined && input?.repair === undefined;
}

/**
 * 줄에서 기다리게 할 이유. 앞 작업에 이어 자동으로 넣은 것(`input.auto`)만 막고, 사람이 누른 작업은 막지 않는다. 강의는
 * 노트에서 업로드까지 작업이 스스로 이어지므로, 작업과 작업 사이가 멈추는 자리다.
 *
 * - 통합 화면의 배분: 일시정지는 모든 작업, 사용량과 순서는 Claude 를 쓰는 작업
 * - 이 플랫폼의 한도: 시간대는 모든 작업, 하루 한도는 새로 쓰는 편(시작한 편은 업로드까지 마친다)
 */
export function heldReason(pace: Pick<AutoGate, 'hold'>, limit: Pick<AutoLimit, 'hoursHold' | 'dailyHold'>): (job: Job) => string | null {
  return (job) => {
    if ((job.input as AutoInput)?.auto !== true) {
      return null;
    }
    const hold = pace.hold();
    if (hold !== null && (hold.kind === 'paused' || usesClaude(job.kind))) {
      return hold.text;
    }
    return limit.hoursHold() ?? (writesEpisode(job) ? limit.dailyHold() : null);
  };
}
