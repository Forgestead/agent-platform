import {
  EXPERIMENT_STATUS_LABELS,
  FINDING_SOURCE_LABELS,
  REFERENCE_STATUS_LABELS,
  RELATION_LABELS,
  STAGE_LABELS,
  VERDICT_LABELS,
} from '../api/research.ts';
import type { StudyResults } from '../api/views.ts';
import type { ComparisonRow, ExperimentRow, FindingRow, ProjectRow, ReferenceRow, TodoRow } from '../db/schema.ts';
import { experimentDir } from '../experiment/plan-md.ts';

/** 보고서 「최근」 절이 보는 기간(일). */
export const REPORT_RECENT_DAYS = 7;
const DAY_MS = 86_400_000;

export interface ReportData {
  readonly project: ProjectRow;
  readonly references: readonly ReferenceRow[];
  readonly comparisons: readonly ComparisonRow[];
  readonly experiments: readonly ExperimentRow[];
  readonly findings: readonly FindingRow[];
  readonly todos: readonly TodoRow[];
  /** 보고서를 만든 시각(시험이 고정한다). */
  readonly now: Date;
}

/** 한 줄로 접는다(줄바꿈이 마크다운 구조를 만들지 않게). */
function line(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** 표 칸: 한 줄로 접고 `|` 를 이스케이프. */
function cell(s: string): string {
  return line(s).replaceAll('|', '\\|');
}

function day(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function metricsText(e: ExperimentRow): string {
  const ms = e.metrics ?? [];
  return ms.length === 0
    ? '-'
    : ms.map((m) => `${m.name} ${Number(m.value.toPrecision(6))}${m.unit === null ? '' : ` ${m.unit}`}`).join(', ');
}

/**
 * 연구 보고서(Markdown, Claude 호출 없이 기록에서): 연구 질문과 단계, 최근 {@link REPORT_RECENT_DAYS}일에 끝난 실험과 새 발견,
 * 차별점과 공백, 실험 표(상태, 가설 판정, 지표)와 결론, 핵심 발견, 참고 문헌 표(관계, 관련도), 열린 할 일. 사람이 적은 메모도
 * 싣는다. 주간 보고나 원고 뼈대의 출발점이다.
 */
export function renderReport(d: ReportData): string {
  const p = d.project;
  const inSet = `비교한 문헌 ${d.comparisons.length}편 안에서의 판단이다.`;
  const since = d.now.getTime() - REPORT_RECENT_DAYS * DAY_MS;
  const compared = new Map(d.comparisons.map((c) => [c.referenceId, c]));
  const exps = [...d.experiments].sort((a, b) => a.no - b.no);
  const recentExps = exps.filter((e) => e.finishedAt !== null && e.finishedAt.getTime() >= since);
  const recentFinds = d.findings.filter((f) => f.createdAt.getTime() >= since);
  const recentRefs = d.references.filter((r) => r.createdAt.getTime() >= since);
  const open = d.todos.filter((t) => !t.done);
  const out: string[] = [
    `# 연구 보고서: ${line(p.name)}`,
    '',
    `- 만든 날: ${day(d.now)} (Research Agent가 기록에서 만든 요약)`,
    `- 연구 질문: ${p.question === null ? '(아직 없음)' : line(p.question)}`,
    `- 단계: ${STAGE_LABELS[p.stage]}`,
    `- 참고 문헌 ${d.references.length}편, 실험 ${exps.length}개, 발견 ${d.findings.length}개, 열린 할 일 ${open.length}개`,
    '',
    `## 최근 ${REPORT_RECENT_DAYS}일`,
    '',
    ...(recentExps.length + recentFinds.length + recentRefs.length === 0
      ? ['(이 기간에 새로 끝난 실험, 발견, 참고 문헌이 없다)']
      : [
          ...recentExps.map(
            (e) =>
              `- 실험 ${String(e.no).padStart(3, '0')} 「${line(e.title)}」: ${EXPERIMENT_STATUS_LABELS[e.status]}${e.verdict === null ? '' : `, 결과 ${VERDICT_LABELS[e.verdict]}`}`,
          ),
          ...recentFinds.map((f) => `- 발견(${FINDING_SOURCE_LABELS[f.sourceKind]}): ${line(f.text)}`),
          ...recentRefs.map((r) => `- 참고 문헌 추가: ${line(r.title)}${r.year === null ? '' : ` (${r.year})`}`),
        ]),
    '',
    '## 차별점과 공백',
    '',
    ...(p.positioning === null || p.positioning.differentiators.length + p.positioning.gaps.length === 0
      ? ['(아직 비교 기록이 없다)']
      : [
          inSet,
          '',
          ...p.positioning.differentiators.map((t) => `- 차별점: ${line(t)}`),
          ...p.positioning.gaps.map((t) => `- 공백: ${line(t)}`),
        ]),
    '',
    '## 실험',
    '',
    ...experimentLines(exps),
    '',
    '## 핵심 발견',
    '',
    ...findingLines(d.findings),
    '',
    '## 참고 문헌',
    '',
    ...(d.references.length === 0
      ? ['(없음)']
      : [
          '| 키 | 제목 | 연도 | 상태 | 관계 | 관련도 |',
          '|---|---|---|---|---|---|',
          ...d.references.map((r) => {
            const c = compared.get(r.id);
            return `| \`${cell(r.key)}\` | ${cell(r.title)} | ${r.year ?? '-'} | ${REFERENCE_STATUS_LABELS[r.status]} | ${c === undefined ? '-' : RELATION_LABELS[c.relation]} | ${c?.relevance ?? '-'} |`;
          }),
          ...(d.references.some((r) => r.memo !== null)
            ? ['', ...d.references.filter((r) => r.memo !== null).map((r) => `- \`${r.key}\` 내 메모: ${line(r.memo ?? '')}`)]
            : []),
        ]),
    '',
    '## 열린 할 일',
    '',
    ...(open.length === 0 ? ['(없음)'] : open.map((t) => `- [ ] ${line(t.text)}`)),
    '',
  ];
  return out.join('\n');
}

function experimentLines(exps: readonly ExperimentRow[]): string[] {
  return exps.length === 0
    ? ['(없음)']
    : [
        '| 번호 | 제목 | 상태 | 가설 판정 | 지표 |',
        '|---|---|---|---|---|',
        ...exps.map(
          (e) =>
            `| ${String(e.no).padStart(3, '0')} | ${cell(e.title)} | ${EXPERIMENT_STATUS_LABELS[e.status]} | ${e.verdict === null ? '-' : VERDICT_LABELS[e.verdict]} | ${cell(metricsText(e))} |`,
        ),
        '',
        ...exps
          .filter((e) => e.conclusion !== null || e.memo !== null)
          .flatMap((e) => [
            `### 실험 ${String(e.no).padStart(3, '0')}: ${line(e.title)}`,
            '',
            `- 폴더: \`${experimentDir(e)}/\``,
            `- 가설: ${line(e.hypothesis)}`,
            ...(e.conclusion === null ? [] : [`- 결론: ${line(e.conclusion)}`]),
            ...(e.memo === null ? [] : [`- 내 메모: ${line(e.memo)}`]),
            '',
          ]),
      ];
}

function findingLines(findings: readonly FindingRow[]): string[] {
  return findings.length === 0 ? ['(없음)'] : findings.map((f) => `- ${line(f.text)} (${FINDING_SOURCE_LABELS[f.sourceKind]})`);
}

/** 영상 플랫폼이 받는 그림 */
const FIGURE = /\.(png|jpe?g|webp)$/i;

/**
 * 다른 플랫폼에 보낼 연구 결과: 질문, 차별점, 결과가 나온 실험, 발견과 실험의 그림. 진행 관리에 쓰는 것(할 일, 메모, 폴더)과
 * 끝나지 않은 실험은 싣지 않는다.
 */
export function studyResults(d: Pick<ReportData, 'project' | 'experiments' | 'findings'>): StudyResults {
  const p = d.project;
  const done = d.experiments.filter((e) => e.status === 'DONE').sort((a, b) => a.no - b.no);
  const strong = p.positioning?.differentiators ?? [];
  const body = [
    ...(p.question === null ? [] : ['## 연구 질문', '', line(p.question), '']),
    ...(strong.length === 0 ? [] : ['## 차별점', '', ...strong.map((t) => `- ${line(t)}`), '']),
    ...(done.length === 0
      ? []
      : [
          '## 실험 결과',
          '',
          ...done.flatMap((e) => [
            `### ${line(e.title)}`,
            '',
            `- 가설: ${line(e.hypothesis)}${e.verdict === null ? '' : ` (${VERDICT_LABELS[e.verdict]})`}`,
            ...((e.metrics ?? []).length === 0 ? [] : [`- 지표: ${metricsText(e)}`]),
            ...(e.conclusion === null ? [] : [`- 결론: ${line(e.conclusion)}`]),
            '',
          ]),
        ]),
    ...(d.findings.length === 0 ? [] : ['## 핵심 발견', '', ...findingLines(d.findings), '']),
  ];
  return {
    title: line(p.name),
    body: body.join('\n').trim(),
    figures: [...new Set(done.flatMap((e) => e.artifacts ?? []))].filter((path) => FIGURE.test(path)),
  };
}

/** 내려받는 보고서 이름의 몸통: `<프로젝트 이름>-보고서-<날짜>`. */
export function reportStem(projectName: string, now: Date): string {
  return `${projectName}-보고서-${day(now)}`;
}
