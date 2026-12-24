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
export function mineNote(e: Pick<ExperimentView, 'status' | 'purpose'>): string {
  switch (e.status) {
    case 'PLANNED':
      return '계획을 확인해 주세요';
    case 'APPROVED':
      return '실행 차례를 기다리고 있습니다';
    case 'RUNNING':
      return '실행하고 있습니다';
    case 'DONE':
      return e.purpose === 'judge' ? '판정 기준에 따라 실행한 실험' : '탐색으로 실행한 실험';
    case 'FAILED':
      return '실행이 실패했습니다';
    case 'ABORTED':
      return '실행을 중단했습니다';
  }
}

/** 직접 실행한 실험의 검증 카드에 적는 한 줄. */
export function mineCheckNote(e: Pick<ExperimentView, 'check' | 'purpose'>): string {
  const explored =
    e.purpose === 'explore' ? ' 확정된 판정 기준 없이 실행한 탐색이라, 주장을 지지하거나 반박하는 근거로는 쓰지 않습니다.' : '';
  switch (e.check?.tone) {
    case 'ok':
      return `다른 에이전트가 기록된 값을 보지 않고 결과 파일에서 다시 계산했고, 값과 판정이 같습니다.${explored}`;
    case 'bad':
      return '다른 에이전트가 다시 계산한 값이나 판정이 기록과 다릅니다. 확인하기 전에는 이 결과를 근거로 쓰지 마세요.';
    case 'busy':
      return '다른 에이전트가 결과 파일에서 지표를 다시 계산하고 있습니다.';
    case 'wait':
      return '결과 파일만으로는 지표를 다시 계산하지 못했습니다. 원시 결과를 남기는 새 실험이 필요할 수 있습니다.';
    default:
      return '아직 검증하지 않은 결과입니다.';
  }
}
