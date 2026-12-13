import type { ExperimentRow, ReferenceRow } from '../db/schema.ts';
import { experimentDir } from '../experiment/plan-md.ts';

/**
 * 작업마다 Claude 에게 주는 첫 프롬프트. 문맥(개요, 문헌, 발견, 할 일)은 시스템 프롬프트 덧붙임에 있다.
 */

export function overviewPrompt(): string {
  return [
    '이 폴더를 읽고(Glob, Grep, Read) 연구 개요 RESEARCH.md 의 초안을 써라.',
    '- 절은 `## 연구 질문`(한 줄), `## 방법`, `## 기여`, `## 현재 상태` 이다. 절마다 2~4줄로 짧게 쓴다.',
    '- RESEARCH.md 가 이미 있으면 사람이 쓴 내용을 지우지 말고 빈 절만 채운다.',
    '- 파일은 RESEARCH.md 하나만 쓸 수 있다.',
    '- 끝나면 set_stage 로 지금 단계를, add_todo 로 다음 할 일을 3개 이내로 기록한다.',
    '- 답은 한두 줄.',
  ].join('\n');
}

export function analyzePrompt(ref: ReferenceRow): string {
  return [
    `참고 문헌 id ${ref.id}(\`${ref.file ?? '파일 없음'}\`)을 Read 로 읽고 분석하라. 쪽이 많으면 pages 로 나눠 읽는다.`,
    `1. save_paper_analysis 를 한 번 불러 기록한다(referenceId: ${ref.id}). 칸마다 1~3문장, 지표는 논문의 수치 그대로.`,
    `2. 내 연구(RESEARCH.md)에 중요한 점이 있으면 record_finding(sourceKind: PAPER, sourceId: "${ref.id}")으로 1~2개 남긴다.`,
    '답은 한 줄.',
  ].join('\n');
}

export function comparePrompt(refs: readonly ReferenceRow[]): string {
  return [
    '내 연구(RESEARCH.md)와 분석한 참고 문헌을 비교하라. 논문 노트는 references/notes/<키>.md 에 있다.',
    '1. 아래 참고 문헌마다 save_comparison 을 부른다.',
    ...refs.map((r) => `   - id ${r.id}, \`${r.key}\`, ${r.title}`),
    '2. 마지막에 save_positioning 으로 내 연구의 차별점과 문헌의 공백을 남긴다.',
    '3. 중요한 발견은 record_finding 으로 남긴다.',
    '답은 세 줄 이내.',
  ].join('\n');
}

export function searchPrompt(keywords: readonly string[]): string {
  return [
    `키워드: ${keywords.join(', ')}`,
    'WebSearch 로 내 연구와 관련된 논문을 찾아 add_candidate 로 5~10개 기록하라.',
    '- 이미 참고 문헌 목록에 있는 논문은 뺀다.',
    '- pdfUrl 은 PDF 를 바로 받을 수 있는 주소만 넣는다(arXiv 는 https://arxiv.org/pdf/<번호>). 모르면 뺀다.',
    '- 추천 이유는 내 연구와 어떻게 닿는지 한 문장.',
    '답은 한 줄.',
  ].join('\n');
}

export function chatPrompt(message: string): string {
  return message;
}

export function planPrompt(idea: string): string {
  return [
    `실험 아이디어: ${idea}`,
    '',
    '이 아이디어로 작고 빨리 끝나는 실험 하나를 설계해 propose_experiment 로 기록하라.',
    '- 명령은 실험 폴더(experiments/<번호>-<이름>/) 안에서 돈다고 보고, 결과는 그 폴더에 파일로 남기게 한다.',
    '- 지금은 계획만 한다(셸을 쓸 수 없다). 사람이 승인하면 같은 세션에서 실행한다.',
    '답은 한 줄.',
  ].join('\n');
}

export function replanPrompt(exp: ExperimentRow, feedback: string): string {
  return [
    `실험 ${exp.no}「${exp.title}」 계획에 대한 사람의 피드백: ${feedback}`,
    '',
    '피드백을 반영해 propose_experiment 로 계획을 다시 기록하라(같은 실험의 계획을 고친다). 답은 한 줄.',
  ].join('\n');
}

export function runPrompt(exp: ExperimentRow): string {
  const dir = experimentDir(exp);
  return [
    `사람이 승인한 실험 ${exp.no}「${exp.title}」(실험 id ${exp.id})을 실행하라.`,
    `- 실험 폴더: ${dir}/ (계획은 ${dir}/plan.md). 코드, 결과, 그림은 이 폴더 안에 만든다.`,
    '- 셸은 샌드박스 안에서 돈다: 쓰기는 프로젝트 폴더 안만, 네트워크는 허용한 도메인만 된다.',
    '- 명령은 작게 나눠 돌리고, 오래 걸리는 일은 피한다.',
    `- 끝나면 record_experiment_result 로 결과를 기록한다(experimentId: ${exp.id}, 지표는 숫자, 만든 파일은 실험 폴더 기준 상대 경로).`,
    '  실패해도 status FAILURE 로 이유와 함께 기록한다.',
    `- 중요한 발견은 record_finding(sourceKind: EXPERIMENT, sourceId: "${exp.id}")으로 남긴다.`,
    '답은 세 줄 이내.',
  ].join('\n');
}

export function statusPrompt(): string {
  return [
    '연구 현황을 정리하라. 폴더와 위 문맥(개요, 참고 문헌, 발견, 할 일, 실험)을 본다.',
    '1. set_stage 로 지금 단계를 기록한다.',
    '2. add_todo 로 다음 할 일을 3개 이내로 기록한다(열린 할 일과 겹치지 않게).',
    '3. 놓친 중요한 발견이 있으면 record_finding 으로 남긴다.',
    '답은 세 줄 이내의 요약.',
  ].join('\n');
}
