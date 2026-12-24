/** 실험 목록 한 줄기: 직접 실행한 실험과 연구팀의 실험을 최근 것부터 섞는다(순수 함수, 시험: test/team.test.ts). */
import type { Check, RunView } from '@api/harness.ts';
import type { ExperimentView } from '@api/views.ts';

export type Who = 'all' | 'mine' | 'team';
export const WHO_LABELS: Readonly<Record<Who, string>> = { all: '전체', mine: '직접 실행', team: '연구팀' };

export type ExperimentRow =
  | { readonly type: 'mine'; readonly key: string; readonly at: number; readonly e: ExperimentView }
  | { readonly type: 'team'; readonly key: string; readonly at: number; readonly run: RunView };

export function experimentRows(exps: readonly ExperimentView[], runs: readonly RunView[], who: Who): ExperimentRow[] {
  const mine = exps.map((e): ExperimentRow => ({ type: 'mine', key: `e${e.id}`, at: e.startedAt ?? e.createdAt, e }));
  const team = runs.map((run): ExperimentRow => ({ type: 'team', key: `r${run.id}`, at: run.startedAt, run }));
  return [...(who === 'team' ? [] : mine), ...(who === 'mine' ? [] : team)].sort((a, b) => b.at - a.at);
}

/** 연구팀 실험의 배지. 끝난 실행은 검증 표시를, 그 밖에는 실행 상태를 보인다. */
export function runBadge(run: Pick<RunView, 'state' | 'stateLabel' | 'check'>): Check {
  if (run.check !== null) {
    return run.check;
  }
  const tone = run.state === 'FAILED' ? 'bad' : run.state === 'STOPPED' ? 'plain' : 'busy';
  return { label: run.stateLabel, tone };
}

/** 연구팀 실험 결과를 어디까지 믿어도 되는지 한 줄. 결과가 없는 실행이면 null. */
export function checkNote(check: Check | null): string | null {
  if (check === null) {
    return null;
  }
  switch (check.tone) {
    case 'ok':
      return '다른 에이전트의 검증을 통과한 결과입니다.';
    case 'busy':
      return '다른 에이전트가 검증하고 있습니다. 통과하기 전에는 연구에 반영되지 않습니다.';
    default:
      return '아직 검증을 거치지 않은 결과입니다.';
  }
}

/** 직접 실행한 실험의 한 줄. */
export function mineNote(status: ExperimentView['status']): string {
  switch (status) {
    case 'PLANNED':
      return '계획을 확인해 주세요';
    case 'APPROVED':
      return '실행 차례를 기다리고 있습니다';
    case 'RUNNING':
      return '실행하고 있습니다';
    case 'DONE':
      return '검증을 거치지 않은 결과';
    case 'FAILED':
      return '실행이 실패했습니다';
    case 'ABORTED':
      return '실행을 중단했습니다';
  }
}
