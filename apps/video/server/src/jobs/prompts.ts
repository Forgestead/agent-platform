import { targetRange } from '../api/limits.ts';
import { CHARS_PER_SECOND } from '../api/reading.ts';
import { type Category, CATEGORY_LABELS, type PlanData, STAGE_LABELS, type StageName } from '../api/stage-data.ts';
import type { AssetService } from '../asset/asset-service.ts';
import type { AssetRow, ProjectRow, QuestionRow, StageOutputRow } from '../db/schema.ts';
import type { ProjectService } from '../project/project-service.ts';
import { itemLabel } from '../stage/diff.ts';
import { formatSeconds, stageMarkdown } from '../stage/markdown.ts';
import type { StageService } from '../stage/stage-service.ts';

/**
 * 시스템 프롬프트 덧붙임과 작업 글(설계 6.3). 덧붙임에는 규칙과 함께 영상 설정(분류별 지침, 기획이면 목표 길이),
 * 설명 전문, 자료 목록과 분석 요약, 승인된 앞 단계 기록, 답한 질문, 그 단계의 피드백(항목별 코멘트 포함)을 싣는다.
 * 자료와 설명에 사람이 붙인 코멘트는 그 자료 줄 아래와 그 설명 머리에 싣는다.
 * 단계 세션을 이어 써도 덧붙임은 실행마다 새로 만든다(core: `snapshot: false`).
 */

/** 설명 전문의 상한(글자). 넘으면 뒤를 줄이고 파일을 Read 로 읽으라고 안내한다. */
export const BRIEFS_MAX_CHARS = 60_000;

export interface PromptDeps {
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly stages: StageService;
}

export interface PromptContext {
  readonly project: ProjectRow;
  /** 단계 작업의 단계(자료 분석이면 null). */
  readonly stage: StageName | null;
  readonly materials: readonly AssetRow[];
  readonly briefs: readonly { readonly row: AssetRow; readonly text: string }[];
  /** 승인된 앞 단계(그 단계보다 앞의 것만). */
  readonly upstream: readonly StageOutputRow[];
  readonly questions: readonly QuestionRow[];
  /** 다시 하기가 고칠 판(피드백이 달린 판). */
  readonly revise: StageOutputRow | null;
  /** 고칠 판을 단계 세션 밖에서 고쳤으면 누가 고쳤나(단계 세션은 그 내용을 모른다). */
  readonly revisedBy: 'chat' | 'person' | null;
  readonly assetNames: ReadonlyMap<number, string>;
}

/** `groupId` 를 주면 그 묶음의 영상이 쓰는 자료만 싣는다(null 은 묶음 없는 영상). 주지 않으면 프로젝트의 자료 모두. */
export function buildContext(
  deps: PromptDeps,
  projectId: number,
  stage: StageName | null,
  reviseVersionId: number | null,
  groupId?: number | null,
): PromptContext {
  const list = (kind: 'MATERIAL' | 'BRIEF') =>
    groupId === undefined ? deps.assets.list(projectId, kind) : deps.assets.listFor(projectId, groupId, kind);
  const project = deps.projects.get(projectId);
  const materials = list('MATERIAL');
  const briefs = list('BRIEF').map((row) => ({ row, text: deps.assets.briefText(row) }));
  const before: readonly StageName[] = stage === 'SCRIPT' ? ['PLAN'] : stage === 'SCENES' ? ['PLAN', 'SCRIPT'] : [];
  const upstream = before.map((s) => deps.stages.approved(projectId, s)).filter((v): v is StageOutputRow => v !== null);
  const revise = reviseVersionId === null ? null : deps.stages.version(reviseVersionId);
  const author = revise === null ? 'stage' : deps.stages.authorOf(revise);
  return {
    project,
    stage,
    materials,
    briefs,
    upstream,
    questions: deps.stages.questions(projectId),
    revise,
    revisedBy: author === 'stage' ? null : author,
    assetNames: new Map(materials.map((m) => [m.id, m.file])),
  };
}

const RULES = [
  '# Video Agent 작업 규칙',
  '',
  '너는 유튜브 영상 기획을 돕는다. 작업 디렉터리는 이 프로젝트 폴더다.',
  '',
  '- 파일을 만들거나 고치지 않는다(쓰기 도구가 없다). 결과는 맞춤 도구(mcp__video__*)로만 기록한다.',
  '  화면은 그 기록을 칩, 카드, 타임라인 막대로 보여 준다. 긴 글 대신 기록을 남긴다.',
  '- 마지막 답은 5줄 이내로 짧게 쓴다(무엇을 기록했는지만).',
  '- 모호한 것은 ask_question 으로 남기고, 답을 기다리지 말고 합리적인 가정으로 기록을 마저 남긴다.',
  '- 자료는 materials/ 에 있다. PDF 와 이미지는 Read 로 직접 읽는다. PPTX 는 서버가 뽑은 글(materials/<파일>.pptx.md)을 읽는다.',
  '- 설명(사람이 쓴 요청)은 briefs/ 에 있고 아래에 전문을 싣는다.',
  '- 자료를 가리킬 때는 자료 id 와 쪽(PDF)/슬라이드(PPTX) 번호를 쓴다.',
];

/** 읽는 시간 규칙: 프로젝트의 말하기 속도(비우면 초당 7자). 내레이션 길이를 구성 초에 맞추는 기준이다. */
function readingRule(ctx: PromptContext): string {
  return `- 대본의 읽는 시간은 서버가 한국어 초당 ${ctx.project.speechRate ?? CHARS_PER_SECOND}자(공백 제외)로 계산한다.`;
}

/** 코멘트 줄의 머리. 자료 목록, 설명 전문, 자료 분석 작업 글이 같은 말을 쓴다. */
const COMMENT_HEAD = '사람의 코멘트';
const COMMENT_RULE = `- 자료나 설명에 「${COMMENT_HEAD}」가 붙어 있으면 그것을 어떻게 쓸지에 대한 사람의 지시다. 그대로 따른다.`;

/**
 * 분류별 지침(「영상 설정」 절에 싣는다). 분류를 늘리면 `api/stage-data.ts` 의 `CATEGORIES`, `CATEGORY_LABELS` 와
 * 여기에 함께 더한다.
 */
export const CATEGORY_GUIDES: Readonly<Record<Category, readonly string[]>> = {
  LECTURE: [
    '시청자가 배워 가는 강의 영상이다. 기획의 목표는 학습 목표(보고 나면 할 수 있는 것)로 적는다.',
    '구성은 개념 -> 예시 -> 정리 순서로 짜고, 맺음에서 배운 것을 짧게 정리한다.',
    '말투는 차분히 가르치는 어조다. 새 용어는 처음 나올 때 풀어 준다.',
    '새 개념은 한 번에 하나씩, 단계별로 설명한다.',
  ],
  TALK: [
    '청중을 설득하는 발표 영상이다. 기획의 목표는 청중이 받아들일 제안이나 결론으로 적는다.',
    '구성은 문제 -> 제안 -> 근거 -> 맺음 순서로 짠다.',
    '핵심 메시지는 적게 잡고, 도입과 근거와 맺음에서 되풀이한다.',
    '화면은 발표자와 발표 자료(슬라이드)가 중심이다.',
  ],
};

export function systemAppend(ctx: PromptContext): string {
  const commented = [...ctx.materials, ...ctx.briefs.map((b) => b.row)].some((a) => a.comment !== null);
  const parts: string[] = [...RULES, readingRule(ctx), ...(commented ? [COMMENT_RULE] : []), '', `## 프로젝트: ${ctx.project.name}`, ''];
  parts.push(...settingsBlock(ctx), ...briefsBlock(ctx), '', ...materialsBlock(ctx));
  for (const row of ctx.upstream) {
    parts.push(
      '',
      `## 승인된 ${STAGE_LABELS[row.stage]}(v${row.version})`,
      '',
      stageMarkdown(row.stage, row.version, row.data, ctx.assetNames),
    );
  }
  parts.push(...questionsBlock(ctx));
  if (ctx.revise !== null) {
    parts.push(...reviseBlock(ctx, ctx.revise));
  }
  return parts.join('\n');
}

/** 사람이 넣은 근거: 설명 전문, 자료 목록, 질문과 답(내용 검증이 쓴다). */
export function sourceBlocks(ctx: PromptContext): string[] {
  return [...briefsBlock(ctx), '', ...materialsBlock(ctx), ...questionsBlock(ctx)];
}

export type PromptJob =
  | { readonly kind: 'MATERIAL'; readonly asset: AssetRow }
  | { readonly kind: 'PLAN' | 'SCRIPT' | 'SCENES' }
  | { readonly kind: 'REVISE'; readonly stage: StageName; readonly version: number };

const SAVE_TOOL: Readonly<Record<StageName, string>> = { PLAN: 'save_plan', SCRIPT: 'save_script', SCENES: 'save_scenes' };

export function jobPrompt(ctx: PromptContext, job: PromptJob): string {
  const target = ctx.project.targetSec;
  switch (job.kind) {
    case 'MATERIAL': {
      const a = job.asset;
      const read =
        a.extractedFile === null
          ? `\`materials/${a.file}\` 를 Read 로 읽어라.`
          : `슬라이드 글과 발표자 노트는 \`${a.extractedFile}\` 에 있다. 그 파일을 Read 로 읽어라(PPTX 파일은 직접 읽지 못한다).`;
      return [
        `자료 #${a.id} \`materials/${a.file}\`(${typeLabel(a)})를 분석하라. ${read}`,
        `영상 기획에 쓸 요약, 핵심 포인트, 쓸 만한 곳(쪽/슬라이드 번호와 메모)을 save_material_notes(assetId: ${a.id})로 한 번 기록하라.`,
        '설명(시스템 프롬프트)을 보고 이 영상에 쓸모 있는 것을 고른다.',
        ...(a.comment === null ? [] : [`이 자료에 붙은 ${COMMENT_HEAD}: ${a.comment}`]),
      ].join('\n');
    }
    case 'PLAN':
      return [
        '설명과 자료 분석(시스템 프롬프트)을 바탕으로 영상 기획을 짜서 save_plan 으로 기록하라.',
        '필요하면 자료 원문을 Read 로 확인하고, 사실 확인이 필요하면 웹 검색을 써도 된다.',
        ...(target === null ? [] : [targetLine(target)]),
        '구성마다 쓸 자료(자료 id 와 쪽/슬라이드 번호)를 이어라. 구성의 초를 합하면 목표 길이가 되게 하라.',
        '「지난 영상 성과」가 실려 있고 그것을 보고 정한 것이 있으면, 마지막 답에 어느 영상의 어떤 숫자를 보고 무엇을 정했는지 한 줄로 적어라.',
        '모호한 것은 ask_question 으로 남기되, 기획은 가정으로 끝까지 저장하라.',
      ].join('\n');
    case 'SCRIPT':
      return [
        '승인된 기획(시스템 프롬프트)의 구성마다 내레이션과 화면 텍스트을 써서 save_script 로 기록하라.',
        '구성 id 와 초는 기획을 따른다. 저장 결과에 넘침이 있으면 내레이션을 줄여 다시 저장하라.',
      ].join('\n');
    case 'SCENES':
      return [
        '승인된 대본(시스템 프롬프트)을 장면으로 나눠 save_scenes 로 기록하라.',
        '장면마다 화면 설명, 내레이션 발췌, 자료 출처(자료 id 와 쪽/슬라이드 번호), 촬영/화면 종류, 대본의 구성 id 를 남긴다.',
        '장면의 초를 합하면 대본 길이와 비슷하게 하라.',
      ].join('\n');
    default:
      return [
        `${STAGE_LABELS[job.stage]}(v${job.version})에 대한 피드백(시스템 프롬프트의 「이번 피드백」)을 반영해 고친 새 버전을 ${SAVE_TOOL[job.stage]} 로 기록하라.`,
        '피드백이 닿지 않은 항목은 그대로 두고, 같은 구성은 같은 id 를 쓴다.',
        ...(job.stage === 'PLAN' && target !== null ? [targetLine(target)] : []),
        ...(job.stage === 'PLAN' ? clearedLines(ctx) : []),
      ].join('\n');
  }
}

/** 목표 길이 한 줄. `save_plan` 의 검사(`api/limits.ts` 의 `targetRange`)와 같은 범위를 적는다. */
function targetLine(targetSec: number): string {
  const { min, max } = targetRange(targetSec);
  return `목표 길이는 ${formatSeconds(targetSec)}(${targetSec}초)이다. save_plan 의 durationSec 와 구성 초의 합계는 ${min}~${max}초 안이어야 한다.`;
}

/**
 * 기획 다시 하기에서, 고칠 판을 만들 때 있던 설정을 지금 지웠으면 그것을 알리는 줄.
 * 다시 하기는 앞 세션을 이어 써서 옛 분류 지침과 목표 길이가 대화에 남아 있다. 지웠다고 말하지 않으면 계속 따른다.
 * 처음부터 설정이 없던 판(0.2.0 의 판 포함)에는 줄이 없다.
 */
function clearedLines(ctx: PromptContext): string[] {
  const made = ctx.stage === 'PLAN' && ctx.revise?.stage === 'PLAN' ? (ctx.revise.data as PlanData).madeWith : undefined;
  if (made === undefined) {
    return [];
  }
  const out: string[] = [];
  if (made.category !== null && ctx.project.category === null) {
    out.push(`지금은 분류가 없다(고칠 버전을 만들 때의 분류: ${CATEGORY_LABELS[made.category]}). 앞의 분류 지침은 따르지 않는다.`);
  }
  if (made.targetSec !== null && ctx.project.targetSec === null) {
    out.push(`지금은 목표 길이가 없다(고칠 버전을 만들 때의 목표 길이: ${formatSeconds(made.targetSec)}). 앞의 길이 제한은 따르지 않는다.`);
  }
  return out;
}

/** 「영상 설정」: 분류와 그 지침(모든 작업), 목표 길이(기획 작업만 — 대본과 장면의 길이는 승인된 기획이 정한다). */
function settingsBlock(ctx: PromptContext): string[] {
  const { category, targetSec } = ctx.project;
  const lines: string[] = [];
  if (category !== null) {
    lines.push(`- 분류: ${CATEGORY_LABELS[category]}`, ...CATEGORY_GUIDES[category].map((g) => `  - ${g}`));
  }
  if (ctx.stage === 'PLAN' && targetSec !== null) {
    lines.push(`- ${targetLine(targetSec)}`);
  }
  lines.push(...clearedLines(ctx).map((line) => `- ${line}`));
  return lines.length === 0 ? [] : ['## 영상 설정', '', ...lines, ''];
}

function briefsBlock(ctx: PromptContext): string[] {
  const out = ['## 설명(사람이 쓴 요청, 전문)', ''];
  if (ctx.briefs.length === 0) {
    return [...out, '(설명이 없다. 자료만 보고 짠다.)'];
  }
  let room = BRIEFS_MAX_CHARS;
  for (const { row, text } of ctx.briefs) {
    const path = `briefs/${row.file}`;
    out.push(`### ${path}`, '');
    if (row.comment !== null) {
      out.push(`${COMMENT_HEAD}: ${row.comment}`, '');
    }
    if (room <= 0) {
      out.push(`(설명이 길어 싣지 않았다. ${path} 를 Read 로 읽어라.)`, '');
      continue;
    }
    if (text.length > room) {
      out.push(text.slice(0, room), '', `(뒤 ${text.length - room}자 줄임. 전문은 ${path} 를 Read 로 읽어라.)`, '');
      room = 0;
    } else {
      out.push(text.trimEnd(), '');
      room -= text.length;
    }
  }
  return out;
}

function materialsBlock(ctx: PromptContext): string[] {
  const out = ['## 자료 목록과 분석 요약', ''];
  if (ctx.materials.length === 0) {
    return [...out, '(자료가 없다.)'];
  }
  for (const a of ctx.materials) {
    const extracted = a.extractedFile === null ? '' : `, 뽑은 글 \`${a.extractedFile}\``;
    out.push(`- 자료 #${a.id} \`materials/${a.file}\` (${typeLabel(a)}${extracted}): ${statusLabel(a)}`);
    if (a.comment !== null) {
      out.push(`  - ${COMMENT_HEAD}: ${a.comment}`);
    }
    if (a.analysis !== null) {
      out.push(`  - 요약: ${a.analysis.summary.replace(/\s*\n\s*/g, ' ')}`, `  - 핵심: ${a.analysis.keyPoints.join(' / ')}`);
      if (a.analysis.usefulSpots.length > 0) {
        out.push(
          `  - 쓸 만한 곳: ${a.analysis.usefulSpots.map((s) => `${s.page === null ? '전체' : `p.${s.page}`} ${s.note}`).join('; ')}`,
        );
      }
    }
  }
  return out;
}

function questionsBlock(ctx: PromptContext): string[] {
  const answered = ctx.questions.filter((q) => q.status === 'ANSWERED');
  const open = ctx.questions.filter((q) => q.status === 'OPEN');
  const out: string[] = [];
  if (answered.length > 0) {
    out.push('', '## 답한 질문', '');
    for (const q of answered) {
      out.push(`- Q(${STAGE_LABELS[q.stage]}): ${q.text} (묻는 이유: ${q.why})`, `  A: ${q.answer ?? ''}`);
    }
  }
  if (open.length > 0) {
    out.push('', '## 아직 답이 없는 질문(다시 묻지 않는다)', '');
    out.push(...open.map((q) => `- Q(${STAGE_LABELS[q.stage]}): ${q.text}`));
  }
  return out;
}

function reviseBlock(ctx: PromptContext, row: StageOutputRow): string[] {
  const label = `${STAGE_LABELS[row.stage]} v${row.version}`;
  const out = ['', `## 이번 피드백(${label})`, ''];
  const fb = row.feedback;
  if (fb === null) {
    out.push('(피드백 글이 없다.)');
  } else {
    if (fb.text !== '') {
      out.push(`전체: ${fb.text}`);
    }
    if (fb.comments.length > 0) {
      out.push('', '항목별:', ...fb.comments.map((c) => `- ${itemLabel(row.stage, row.data, c.item)}: ${c.text}`));
    }
  }
  out.push('', `## 고칠 버전(${label})`, '');
  if (ctx.revisedBy === 'chat') {
    out.push(
      '이 버전은 사람이 채팅으로 시켜 일부를 고친 버전이다(이 대화에서 네가 저장한 버전과 다를 수 있다). 아래 문서를 기준으로, 피드백이 바꾸라고 한 곳이 아니면 그대로 둔다.',
      '',
    );
  } else if (ctx.revisedBy === 'person') {
    // 이어 쓰는 세션은 사람이 고치기 전의 판을 기억한다 — 아래 문서가 기준임을 알린다
    out.push(
      '이 버전은 사람이 화면에서 직접 고친 버전이다(이 대화에서 네가 저장한 버전과 다를 수 있다). 아래 문서를 기준으로, 사람이 고친 글은 피드백이 바꾸라고 한 곳이 아니면 그대로 둔다.',
      '',
    );
  }
  out.push(stageMarkdown(row.stage, row.version, row.data, ctx.assetNames));
  return out;
}

function typeLabel(a: AssetRow): string {
  if (a.mime === 'application/pdf') {
    return a.pages === null ? 'PDF' : `PDF, 약 ${a.pages}쪽`;
  }
  if (a.mime.startsWith('image/')) {
    return '이미지';
  }
  return a.pages === null ? 'PPTX' : `PPTX, ${a.pages}장`;
}

function statusLabel(a: AssetRow): string {
  switch (a.status) {
    case 'DONE':
      return '분석 끝';
    case 'FAILED':
      return '분석 실패';
    default:
      return '분석 전';
  }
}
