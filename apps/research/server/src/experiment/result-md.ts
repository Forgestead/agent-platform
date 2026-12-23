import { EXPERIMENT_STATUS_LABELS, VERDICT_LABELS } from '../api/research.ts';
import type { ExperimentRow } from '../db/schema.ts';
import { experimentDir } from './plan-md.ts';

/** `result.md` 첫 줄의 표식. 서버가 끝난 실험 기록에서 만든 파일이다. */
export const RESULT_MD_MARK = '<!-- 서버가 실험 기록에서 만든 결과입니다. 고쳐도 다음 기록 때 다시 쓰입니다. -->';

/** 끝난 실험의 `result.md` 자리(프로젝트 폴더 기준). */
export function resultMdPath(exp: Pick<ExperimentRow, 'no' | 'slug'>): string {
  return `${experimentDir(exp)}/result.md`;
}

type ResultSource = Pick<
  ExperimentRow,
  | 'no'
  | 'slug'
  | 'title'
  | 'hypothesis'
  | 'status'
  | 'verdict'
  | 'verdictBy'
  | 'metrics'
  | 'artifacts'
  | 'conclusion'
  | 'reproduction'
  | 'runInfo'
  | 'startedAt'
  | 'finishedAt'
>;

/** 표 칸: 줄바꿈은 빈칸으로, `|` 는 이스케이프. */
function cell(s: string): string {
  return s.replace(/[\r\n]+/g, ' ').replaceAll('|', '\\|');
}

/** 시각을 `2026-12-20 10:31 UTC` 꼴로(사람이 읽는 파일이라 초는 뺀다). */
function when(d: Date | null): string {
  return d === null ? '-' : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function duration(start: Date | null, end: Date | null): string | null {
  if (start === null || end === null) {
    return null;
  }
  const min = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
  return min < 60 ? `${min}분` : `${Math.floor(min / 60)}시간 ${min % 60}분`;
}

/** 실험 폴더 기준 상대 경로(링크에 쓴다). 실험 폴더 밖 파일은 프로젝트 기준 경로에서 그만큼 올라간다. */
function linkFrom(dir: string, projectPath: string): string {
  return projectPath.startsWith(`${dir}/`) ? projectPath.slice(dir.length + 1) : `../../${projectPath}`;
}

/** 명령 묶음: 명령 안의 가장 긴 backtick 줄보다 긴 울타리로 감싼다. */
function fenced(lines: readonly string[]): string {
  const longest = Math.max(2, ...lines.map((l) => Math.max(0, ...(l.match(/`+/g) ?? []).map((m) => m.length))));
  const fence = '`'.repeat(longest + 1);
  return [`${fence}bash`, ...lines, fence].join('\n');
}

/** 링크 글자와 주소에서 마크다운을 깨는 글자를 막는다. */
function link(label: string, href: string): string {
  const text = label.replace(/[[\]\\]/g, (c) => `\\${c}`);
  return `[${text}](<${href.replace(/[<>\r\n]/g, '')}>)`;
}

/**
 * 끝난 실험의 `result.md`: 상태, 가설과 판정, 결론, 지표, 만든 파일, 재현 정보(명령, 환경, 시드, 커밋, OS).
 * 기록이 원본이고 이 파일은 사본이다. 판정을 고치거나 결과를 다시 기록하면 다시 쓴다.
 */
export function renderResult(exp: ResultSource): string {
  const dir = experimentDir(exp);
  const verdict = exp.verdict === null ? '(없음)' : `${VERDICT_LABELS[exp.verdict]}${exp.verdictBy === 'USER' ? ' (사람이 고침)' : ''}`;
  const took = duration(exp.startedAt, exp.finishedAt);
  const metrics = exp.metrics ?? [];
  const artifacts = exp.artifacts ?? [];
  const rep = exp.reproduction;
  const run = exp.runInfo;
  const out = [
    RESULT_MD_MARK,
    `# 실험 ${String(exp.no).padStart(3, '0')} 결과: ${exp.title}`,
    '',
    `- 상태: ${EXPERIMENT_STATUS_LABELS[exp.status]}`,
    `- 가설 판정: ${verdict}`,
    `- 시작: ${when(exp.startedAt)}, 끝: ${when(exp.finishedAt)}${took === null ? '' : ` (${took})`}`,
    '',
    '## 가설',
    '',
    exp.hypothesis,
    '',
    '## 결론',
    '',
    exp.conclusion ?? '(없음)',
    '',
    '## 지표',
    '',
    ...(metrics.length === 0
      ? ['(없음)']
      : ['| 지표 | 값 | 단위 |', '|---|---|---|', ...metrics.map((m) => `| ${cell(m.name)} | ${m.value} | ${cell(m.unit ?? '')} |`)]),
    '',
    '## 만든 파일',
    '',
    ...(artifacts.length === 0 ? ['(없음)'] : artifacts.map((p) => `- ${link(linkFrom(dir, p), linkFrom(dir, p))}`)),
    '',
    '## 재현',
    '',
    '결과를 다시 내는 명령(실험 폴더에서 차례로):',
    '',
    rep === null || rep.commands.length === 0 ? '(기록 없음)' : fenced(rep.commands),
    '',
    '환경:',
    '',
    ...(rep === null || rep.environment.length === 0 ? ['(기록 없음)'] : rep.environment.map((e) => `- ${e}`)),
    '',
    `- 난수 시드: ${rep?.seed ?? '(없음)'}`,
    `- 프로젝트 커밋: ${run?.gitCommit ?? '(git 저장소 아님)'}${run?.gitDirty === true ? ' (커밋하지 않은 변경 있음)' : ''}`,
    `- OS: ${run?.platform ?? '(모름)'}`,
    '',
  ];
  return out.join('\n');
}
