import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { z } from 'zod';

import { SCRIPT_EDIT_LIMITS } from '../api/limits.ts';
import {
  type PageRef,
  type PlanData,
  type ProjectSettings,
  type ScenesData,
  SHOT_TYPES,
  STAGE_LABELS,
  type StageName,
} from '../api/stage-data.ts';
import type { AssetService } from '../asset/asset-service.ts';
import type { AssetRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import { formatSeconds } from '../stage/markdown.ts';
import { timeScript } from '../stage/reading-time.ts';
import type { StageService } from '../stage/stage-service.ts';
import { PPTX_MIME } from '../upload/check.ts';
import { checkTarget, scriptSectionsOf, ToolInputError } from './tool-checks.ts';

/**
 * 맞춤 도구 다섯(설계 6.2, 앱 안 MCP 서버 `video`). Claude 는 파일을 쓰지 않고 이 도구로 기록만 남긴다.
 * 서버는 실행마다 새로 만든다(core 규칙: 한 인스턴스는 한 연결만). 작업에 준 도구만 싣는다.
 * 입력은 zod 로 모양을 보고, 처리기가 뜻(자료 id, 구성 id, 쪽 번호)을 본다. 잘못이면 이유를 `isError` 로 돌려줘
 * Claude 가 고쳐 다시 부르게 한다.
 */

export const VIDEO_SERVER = 'video';
export const VIDEO_TOOLS = ['save_material_notes', 'save_plan', 'save_script', 'save_scenes', 'ask_question'] as const;
export type VideoToolName = (typeof VIDEO_TOOLS)[number];

export function toolName(name: VideoToolName): string {
  return `mcp__${VIDEO_SERVER}__${name}`;
}

/** 도구 처리기가 아는 것: 어느 프로젝트의 어느 작업인가. */
export interface ToolContext {
  readonly projectId: number;
  readonly jobId: number;
  /** 단계 작업(기획·대본·장면·다시 하기)의 단계. 자료 분석이면 null. */
  readonly stage: StageName | null;
  /** 자료 분석 작업의 자료. 단계 작업이면 null. */
  readonly assetId: number | null;
  /**
   * 작업을 시작할 때의 프로젝트 설정(프롬프트에 실린 값과 같다). `save_plan` 이 목표 길이를 검사하고 판에 찍는다.
   * 단계 작업이 도는 동안에는 설정을 바꿀 수 없다(`machine.ts` 의 `decideSettings`).
   */
  readonly settings: ProjectSettings;
  /** 작업을 시작할 때의 말하기 속도(초당 글자). `save_script` 가 읽는 시간을 이 속도로 잰다. */
  readonly charsPerSec: number;
  readonly assets: AssetService;
  readonly stages: StageService;
  /**
   * 이 작업에서 `ask_question` 이 돌려준 열린 질문 id 를 모은다(새 질문과, 앞 작업이 남겨 아직 열린 같은 질문).
   * 처리기가 「질문만 남기고 끝났는가」를 이것으로 센다 — 질문의 `job_id` 는 처음 물은 작업이라 그것으로는 셀 수 없다.
   */
  readonly asked?: Set<number>;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const text = (max: number) => z.string().trim().min(1).max(max);
const page = z.number().int().min(1).nullable().describe('쪽(PDF)/슬라이드(PPTX) 번호, 1부터. 이미지나 자료 전체면 null');
const pageRef = z.object({ assetId: z.number().int().describe('자료 id(시스템 프롬프트의 자료 목록)'), page });
const sectionId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, '구성 id 는 영문 소문자·숫자·- 로 32자까지(예: intro, demo-1)');

export function createVideoServer(ctx: ToolContext, names: readonly VideoToolName[]): McpSdkServerConfigWithInstance {
  const all = {
    save_material_notes: tool(
      'save_material_notes',
      '자료 하나의 분석을 기록한다. 요약, 핵심 포인트, 영상에 쓸 만한 곳(쪽/슬라이드 번호와 메모). 파일을 쓰지 말고 이 도구로 남긴다.',
      {
        assetId: z.number().int().describe('분석한 자료 id'),
        summary: text(1500).describe('자료 요약(3~6문장)'),
        keyPoints: z.array(text(200)).min(1).max(12).describe('핵심 포인트(칩 하나에 한 줄)'),
        usefulSpots: z
          .array(z.object({ page, note: text(300) }))
          .max(20)
          .describe('영상에 쓸 만한 곳'),
      },
      (args) =>
        guard('save_material_notes', () => {
          const row = material(ctx, args.assetId);
          if (ctx.assetId !== args.assetId) {
            throw new ToolInputError(`이 작업의 자료 id 는 ${ctx.assetId} 입니다(받은 값 ${args.assetId}).`);
          }
          for (const spot of args.usefulSpots) {
            checkPage(row, spot.page);
          }
          ctx.assets.saveNotes(row.id, { summary: args.summary, keyPoints: args.keyPoints, usefulSpots: args.usefulSpots });
          return `자료 #${row.id}(${row.file}) 분석을 저장했습니다(핵심 포인트 ${args.keyPoints.length}개, 쓸 만한 곳 ${args.usefulSpots.length}곳).`;
        }),
    ),
    save_plan: tool(
      'save_plan',
      '영상 기획을 새 판으로 기록한다. 제목, 대상 시청자, 목표, 길이(초), 말투, 핵심 메시지, 구성(id·이름·초·요약·쓸 자료). ' +
        '다시 하기에서 같은 구성은 앞 판과 같은 id 를 쓴다.',
      {
        title: text(120),
        audience: text(300).describe('대상 시청자'),
        goal: text(500).describe('영상의 목표'),
        durationSec: z.number().int().min(10).max(7200).describe('영상 길이(초). 시스템 프롬프트에 목표 길이가 있으면 그 범위 안으로'),
        tone: text(200).describe('말투'),
        keyMessages: z.array(text(300)).min(1).max(10).describe('핵심 메시지'),
        sections: z
          .array(
            z.object({
              id: sectionId,
              name: text(80),
              seconds: z.number().int().positive().max(3600).describe('이 구성에 배정한 초'),
              summary: text(600),
              materials: z.array(pageRef).max(20).describe('이 구성에 쓸 자료'),
            }),
          )
          .min(1)
          .max(30)
          .describe('구성(순서대로)'),
      },
      (args) =>
        guard('save_plan', () => {
          requireStage(ctx, 'PLAN');
          uniqueIds(args.sections.map((s) => s.id));
          for (const s of args.sections) {
            checkRefs(ctx, s.materials);
          }
          const total = args.sections.reduce((sum, s) => sum + s.seconds, 0);
          checkTarget(ctx.settings.targetSec, args.durationSec, total);
          // 이 판을 만들 때의 설정은 서버가 찍는다(Claude 입력에는 없다)
          const plan: PlanData = { ...args, madeWith: ctx.settings };
          const row = ctx.stages.save(ctx.projectId, 'PLAN', ctx.jobId, plan);
          return `기획 ${row.version}판을 저장했습니다(구성 ${plan.sections.length}개, 합계 ${formatSeconds(total)} / 길이 ${formatSeconds(plan.durationSec)}).`;
        }),
    ),
    save_script: tool(
      'save_script',
      `대본을 새 판으로 기록한다. 승인된 기획의 구성마다 id·이름·초·내레이션·화면 글. 읽는 시간은 서버가 한국어 초당 ${ctx.charsPerSec}자로 계산해 넘침을 알려 준다.`,
      {
        sections: z
          .array(
            z.object({
              id: sectionId.describe('승인된 기획의 구성 id'),
              name: text(80),
              seconds: z.number().int().positive().max(SCRIPT_EDIT_LIMITS.secondsMax),
              narration: text(SCRIPT_EDIT_LIMITS.narrationMax).describe('내레이션 전문'),
              onScreenText: z.string().trim().max(SCRIPT_EDIT_LIMITS.onScreenTextMax).describe('화면에 띄울 글(없으면 빈 글)'),
            }),
          )
          .min(1)
          .max(30),
      },
      (args) =>
        guard('save_script', () => {
          requireStage(ctx, 'SCRIPT');
          uniqueIds(args.sections.map((s) => s.id));
          const { missing } = scriptSectionsOf(
            ctx,
            args.sections.map((s) => s.id),
          );
          const script = timeScript(args.sections, ctx.charsPerSec);
          const row = ctx.stages.save(ctx.projectId, 'SCRIPT', ctx.jobId, script);
          const over = script.sections.filter((s) => s.overflow);
          return [
            `대본 ${row.version}판을 저장했습니다(구성 ${script.sections.length}개, 배정 ${formatSeconds(script.totalSec)}, 읽는 시간 ${formatSeconds(script.readingTotalSec)}).`,
            over.length > 0
              ? `넘침 ${over.length}개: ${over.map((s) => `${s.id}(${s.readingSec}초 > ${s.seconds}초)`).join(', ')}. 줄이거나 초를 늘려 다시 저장해도 됩니다.`
              : '넘친 구성은 없습니다.',
            missing.length > 0 ? `기획의 구성 중 대본에 없는 것: ${missing.join(', ')}.` : '',
          ]
            .filter((line) => line !== '')
            .join('\n');
        }),
    ),
    save_scenes: tool(
      'save_scenes',
      '장면 목록(스토리보드)을 새 판으로 기록한다. 장면마다 번호·초·화면 설명·내레이션 발췌·자료 출처·촬영/화면 종류·메모·대본 구성 id.',
      {
        scenes: z
          .array(
            z.object({
              no: z.number().int().min(1).max(999).describe('장면 번호(1부터)'),
              seconds: z.number().positive().max(600),
              visual: text(600).describe('화면 설명'),
              narration: z.string().trim().max(1000).describe('이 장면의 내레이션 발췌(없으면 빈 글)'),
              sources: z.array(pageRef).max(10).describe('자료 출처'),
              shot: z
                .enum(SHOT_TYPES)
                .describe('SHOOT 촬영, SCREEN 화면 녹화, MATERIAL 자료 화면, GRAPHIC 그래픽·자막, STOCK 스톡·이미지, OTHER 기타'),
              note: z.string().trim().max(500).describe('메모(없으면 빈 글)'),
              sectionId: sectionId.nullable().describe('대본의 구성 id(없으면 null)'),
            }),
          )
          .min(1)
          .max(200),
      },
      (args) =>
        guard('save_scenes', () => {
          requireStage(ctx, 'SCENES');
          const numbers = args.scenes.map((s) => s.no);
          const dup = numbers.find((n, i) => numbers.indexOf(n) !== i);
          if (dup !== undefined) {
            throw new ToolInputError(`장면 번호 ${dup} 이(가) 겹칩니다. 장면마다 다른 번호를 주세요.`);
          }
          const known = new Set(scriptSectionsOf(ctx, []).known);
          for (const s of args.scenes) {
            checkRefs(ctx, s.sources);
            if (s.sectionId !== null && !known.has(s.sectionId)) {
              throw new ToolInputError(
                `장면 ${s.no} 의 구성 id ${s.sectionId} 이(가) 승인된 대본에 없습니다. 있는 id: ${[...known].join(', ')}.`,
              );
            }
          }
          const sorted = [...args.scenes].sort((a, b) => a.no - b.no);
          const data: ScenesData = { scenes: sorted, totalSec: Math.round(sorted.reduce((sum, s) => sum + s.seconds, 0) * 10) / 10 };
          const row = ctx.stages.save(ctx.projectId, 'SCENES', ctx.jobId, data);
          return `장면 ${row.version}판을 저장했습니다(장면 ${sorted.length}개, 모두 ${formatSeconds(data.totalSec)}).`;
        }),
    ),
    ask_question: tool(
      'ask_question',
      '사람에게 확인할 것을 「확인할 것」 카드로 남긴다(질문과 묻는 이유). 답은 다음 실행의 시스템 프롬프트에 실린다. ' +
        '답을 기다리지 말고, 지금 아는 것으로 기록을 마저 남긴다.',
      { question: text(300), why: text(300).describe('묻는 이유') },
      (args) =>
        guard('ask_question', () => {
          if (ctx.stage === null) {
            throw new ToolInputError('질문은 기획·대본·장면 작업에서만 남깁니다.');
          }
          const row = ctx.stages.ask(ctx.projectId, ctx.stage, ctx.jobId, args.question, args.why);
          if (row.status === 'ANSWERED') {
            return `이미 답한 질문입니다(#${row.id}). 답: ${row.answer ?? ''}. 이 답을 따라 기록하세요.`;
          }
          ctx.asked?.add(row.id);
          if (row.jobId !== ctx.jobId) {
            return `같은 질문이 이미 열려 있습니다(#${row.id}). 다시 묻지 말고 가정으로 기록을 마저 남기세요.`;
          }
          return `「확인할 것」 #${row.id} 를 남겼습니다(${STAGE_LABELS[ctx.stage]}). 답을 기다리지 말고 기록을 마저 남기세요.`;
        }),
    ),
  } satisfies Record<VideoToolName, unknown>;
  return createSdkMcpServer({
    name: VIDEO_SERVER,
    version: '0.1.0',
    // 도구 정의를 ToolSearch 뒤로 미루지 않는다 — 처음부터 보이면 짧은 작업에서 한 턴을 아낀다
    alwaysLoad: true,
    tools: names.map((name) => all[name]),
  });
}

/** 도구가 남기는 것(서버 오류 글에 쓴다). */
const SAVES: Readonly<Record<VideoToolName, string>> = {
  save_material_notes: '자료 분석',
  save_plan: '기획',
  save_script: '대본',
  save_scenes: '장면',
  ask_question: '질문',
};

/**
 * 처리기를 돌려 도구 결과로 바꾼다. 입력 오류(검사에 걸림: `ToolInputError`, 서비스의 `InputError`·`NotFoundError`)는
 * 그 이유를 Claude 에게 준다. 그 밖(DB 제약 등 서버 오류)은 원문을 로그에 남기고 사람이 읽을 이유만 준다 — 원문
 * (예: `FOREIGN KEY constraint failed`)은 Claude 가 고칠 수 있는 것이 아니고 내부를 드러낸다.
 */
async function guard(name: VideoToolName, work: () => string): Promise<ToolResult> {
  try {
    return { content: [{ type: 'text', text: work() }] };
  } catch (e) {
    if (e instanceof ToolInputError || e instanceof InputError || e instanceof NotFoundError) {
      return { content: [{ type: 'text', text: e.message }], isError: true };
    }
    log.error(`맞춤 도구 ${name} 처리 중 오류: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    const text = `서버가 ${SAVES[name]}을 저장하지 못했습니다(서버 오류, 자세한 것은 서버 로그). 같은 입력으로 다시 부르지 말고, 한 일을 짧게 답하고 끝내세요.`;
    return { content: [{ type: 'text', text }], isError: true };
  }
}

function requireStage(ctx: ToolContext, stage: StageName): void {
  if (ctx.stage !== stage) {
    throw new ToolInputError(
      `이 작업은 ${ctx.stage === null ? '자료 분석' : STAGE_LABELS[ctx.stage]} 작업입니다. ${STAGE_LABELS[stage]}은 저장하지 않습니다.`,
    );
  }
}

function uniqueIds(ids: readonly string[]): void {
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup !== undefined) {
    throw new ToolInputError(`구성 id ${dup} 이(가) 겹칩니다. 구성마다 다른 id 를 주세요.`);
  }
}

/** 이 프로젝트의 자료(설명이 아닌)여야 한다. */
function material(ctx: ToolContext, id: number): AssetRow {
  const row = ctx.assets.list(ctx.projectId, 'MATERIAL').find((a) => a.id === id);
  if (row === undefined) {
    const ids = ctx.assets
      .list(ctx.projectId, 'MATERIAL')
      .map((a) => `${a.id}(${a.file})`)
      .join(', ');
    throw new ToolInputError(`자료 id ${id} 은(는) 이 프로젝트의 자료가 아닙니다. 있는 자료: ${ids === '' ? '없음' : ids}.`);
  }
  return row;
}

function checkRefs(ctx: ToolContext, refs: readonly PageRef[]): void {
  for (const ref of refs) {
    checkPage(material(ctx, ref.assetId), ref.page);
  }
}

/**
 * 번호 상한은 PPTX 만 본다(슬라이드 수는 뽑은 글에서 센 정확한 수). PDF 쪽 수는 어림이라(`pdf-pages.ts`, 압축된 쪽 객체를
 * 못 세어 적게 셀 수 있다) 그보다 큰 쪽 번호도 받는다 — 맞는 쪽을 거부하는 것이 틀린 쪽을 받는 것보다 나쁘다.
 */
function checkPage(row: AssetRow, page: number | null): void {
  if (page !== null && row.mime === PPTX_MIME && row.pages !== null && page > row.pages) {
    throw new ToolInputError(`${row.file} 은(는) 슬라이드 ${row.pages}장까지입니다(받은 번호 ${page}).`);
  }
}
