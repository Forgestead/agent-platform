import { STAGE_LABELS } from '../api/research.ts';
import type { ExperimentRow, FindingRow, ProjectRow, ReferenceRow, TodoRow } from '../db/schema.ts';
import { experimentDir } from '../experiment/plan-md.ts';
import { summarize } from '../project/research-md.ts';

/** 시스템 프롬프트 덧붙임의 재료. */
export interface ContextData {
  readonly project: ProjectRow;
  readonly researchMd: string | null;
  readonly references: readonly ReferenceRow[];
  /** 최근 것부터. 앞 5개만 쓴다. */
  readonly findings: readonly FindingRow[];
  /** 열린 할 일. */
  readonly todos: readonly TodoRow[];
  readonly experiments: readonly ExperimentRow[];
}

const MAX_REFERENCES = 60;
const MAX_TODOS = 15;
const MAX_EXPERIMENTS = 15;

const STATUS_TEXT: Readonly<Record<ReferenceRow['status'], string>> = {
  NEW: '분석 전',
  ANALYZING: '분석 중',
  DONE: '분석함',
  FAILED: '분석 실패',
  LINK_ONLY: '링크만(PDF 없음)',
};

/**
 * 모든 작업의 시스템 프롬프트 덧붙임(설계 5.3): 연구 개요 요약, 참고 문헌 목록(키, 제목, 분석 여부), 최근 발견 5개, 열린 할 일,
 * 그리고 「긴 글 대신 기록 도구, 답은 5줄 이내」 안내.
 */
export function contextPrompt(data: ContextData): string {
  const { project } = data;
  const refs = data.references.slice(0, MAX_REFERENCES);
  const lines = [
    '# 연구 플랫폼 문맥',
    '',
    `이 작업은 연구 프로젝트 「${project.name}」의 폴더에서 돈다(지금 단계: ${STAGE_LABELS[project.stage]}).`,
    '폴더 규칙: RESEARCH.md = 연구 개요, references/ = 참고 문헌 PDF, references/notes/<키>.md = 논문 노트(서버가 만든다),',
    'experiments/<번호>-<이름>/ = 실험마다 한 폴더(plan.md 는 서버가 만든다).',
    '',
    '## 기록 원칙',
    '',
    '- 긴 글 대신 기록 도구(mcp__research__*)로 남긴다. 사람은 화면에서 기록을 표, 카드, 차트로 본다.',
    '- 답은 짧게, 5줄 이내로 한다. 자세한 내용은 기록에 담는다.',
    '- 기록 도구가 오류를 돌려주면 이유를 읽고 입력을 고쳐 다시 부른다.',
    '',
    '## 연구 개요 요약 (RESEARCH.md)',
    '',
    data.researchMd === null || data.researchMd.trim() === '' ? '(아직 RESEARCH.md 가 없다)' : summarize(data.researchMd),
    '',
    `## 참고 문헌 (${data.references.length}개: id, 키, 제목, 분석 여부)`,
    '',
    ...(refs.length === 0 ? ['(없음)'] : refs.map((r) => `- id ${r.id}, \`${r.key}\`, ${r.title}${r.year === null ? '' : ` (${r.year})`}: ${STATUS_TEXT[r.status]}`)),
    ...(data.references.length > refs.length ? [`- …그 밖 ${data.references.length - refs.length}개`] : []),
    '',
    '## 최근 발견 5개',
    '',
    ...(data.findings.length === 0 ? ['(없음)'] : data.findings.slice(0, 5).map((f) => `- ${f.text}`)),
    '',
    '## 열린 할 일',
    '',
    ...(data.todos.length === 0 ? ['(없음)'] : data.todos.slice(0, MAX_TODOS).map((t) => `- ${t.text}`)),
    '',
    '## 실험',
    '',
    ...(data.experiments.length === 0
      ? ['(없음)']
      : data.experiments.slice(0, MAX_EXPERIMENTS).map((e) => `- id ${e.id}, ${experimentDir(e)}, ${e.title}: ${e.status}`)),
    '',
  ];
  return lines.join('\n');
}
