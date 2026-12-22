import type { QueueView } from '../api/jobs.ts';
import type { QueueStatus } from './events.ts';

/** 줄 상태 → 응답 모양. 작업과 이벤트의 모양은 제품마다 달라 제품에 둔다. */
export function queueView(status: QueueStatus): QueueView {
  return {
    running: status.running,
    queued: status.queued,
    pausedUntil: status.pausedUntil?.getTime() ?? null,
    pauseReason: status.pauseReason,
  };
}
