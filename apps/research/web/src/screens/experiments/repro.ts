import type { ExperimentView } from '@api/views.ts';

/** 재현 정보 카드의 한 줄: 이름과 값, 값이 없을 때의 흐린 글. */
export interface ReproRow {
  readonly label: string;
  readonly value: string | null;
  readonly empty: string;
  /** 고정폭 글꼴로 보일 값(커밋). */
  readonly mono: boolean;
}

/** 커밋은 앞 12자만 보인다(전체는 제목과 result.md). */
export function shortCommit(commit: string): string {
  return commit.slice(0, 12);
}

/**
 * 재현 정보 카드의 줄(명령 묶음은 따로): 시드, 프로젝트 커밋(커밋하지 않은 변경 표시), OS.
 * 실행 전이거나 0.7.0 전에 끝난 실험은 값이 없다.
 */
export function reproRows(e: Pick<ExperimentView, 'reproduction' | 'runInfo'>): ReproRow[] {
  const run = e.runInfo;
  const commit =
    run === null || run.gitCommit === null
      ? null
      : `${shortCommit(run.gitCommit)}${run.gitDirty === true ? ' (커밋하지 않은 변경 있음)' : ''}`;
  return [
    { label: '난수 시드', value: e.reproduction?.seed ?? null, empty: '없음', mono: true },
    {
      label: '프로젝트 커밋',
      value: commit,
      empty: run === null ? '실행하면 적습니다' : 'git 저장소가 아닙니다',
      mono: true,
    },
    { label: 'OS', value: run?.platform ?? null, empty: '실행하면 적습니다', mono: false },
  ];
}
