import type { ExperimentStatus } from '@api/research.ts';
import type { CommandView, JobStatus } from '@api/views.ts';

import { duration } from '../../lib/format.ts';

/** 명령 하나의 표시 상태: 도는 중, 성공, 실패, 결과 없이 끝남. */
export type CommandState = 'run' | 'ok' | 'fail' | 'lost';

/**
 * 명령이 아직 결과를 받을 수 있는가: 실험이 도는(`RUNNING`) 중이고 실행 작업이 끝나지 않았을 때만이다.
 * 실행 작업을 아직 모르면(null) 실험 상태만 본다.
 */
export function commandsLive(status: ExperimentStatus, runJob: JobStatus | null): boolean {
  return status === 'RUNNING' && (runJob === null || runJob === 'QUEUED' || runJob === 'RUNNING');
}

/**
 * 결과가 없는 명령은 실행이 살아 있을 때만 「도는 중」이다. 실행이 끝났으면(중단, 실패) 결과 없이 끝난 것이라
 * 스피너와 「N째」 시계를 멈춘다.
 */
export function commandState(c: Pick<CommandView, 'ok'>, live: boolean): CommandState {
  if (c.ok !== null) {
    return c.ok ? 'ok' : 'fail';
  }
  return live ? 'run' : 'lost';
}

/** 상태 배지 글. */
export function commandLabel(state: CommandState, status: ExperimentStatus): string {
  if (state === 'lost') {
    return status === 'ABORTED' ? '중단됨' : '결과 없음';
  }
  return state === 'run' ? '실행 중' : state === 'ok' ? '성공' : '실패';
}

/** 걸린 시간 칸: 끝난 명령은 걸린 시간, 도는 명령은 「N째」, 결과 없이 끝난 명령은 모른다고. */
export function commandTook(c: Pick<CommandView, 'durationMs' | 'startedAt'>, state: CommandState, now: number): string {
  if (c.durationMs !== null) {
    return duration(c.durationMs);
  }
  return state === 'run' ? `${duration(now - c.startedAt)}째` : '끝난 시각 모름';
}
