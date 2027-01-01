import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import type { ChatChange } from '../api/chat.ts';
import { countChars } from '../api/reading.ts';
import type { ProjectScreen } from '../api/screens.ts';
import {
  type PageRef,
  type PlanData,
  type Scene,
  type ScenesData,
  type ScriptData,
  STAGE_LABELS,
  type StageData,
  type StageName,
  STAGES,
} from '../api/stage-data.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { AssetService } from '../asset/asset-service.ts';
import { type Edited, editEpisode, editPlan, editScenes, editScript, type ScriptPatch } from '../chat/chat-edits.ts';
import type { EpisodeRow, StageOutputRow } from '../db/schema.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import { checkVisual } from '../render/visual-check.ts';
import { sceneSchema } from '../render/visual-schema.ts';
import { formatSeconds } from '../stage/markdown.ts';
import { CHARS_PER_SECOND, timeScript } from '../stage/reading-time.ts';
import type { StageService } from '../stage/stage-service.ts';
import { LENGTH_RANGE, visualSeconds } from './lecture-tools.ts';
import { checkRefs, checkTarget, guard, scriptSectionsOf, ToolInputError } from './tool-checks.ts';
import { planSectionShape, sceneShape, scriptSectionShape, sectionId, text } from './video-tools.ts';

/**
 * 채팅의 맞춤 도구(앱 안 MCP 서버 `chat`). 지금 기록을 읽고, 말한 곳만 고치고, 도는 작업이 끝난 뒤로 미룬다.
 * 부분 수정은 바꿀 칸만 받는다(나머지는 서버가 그대로 둔다). 그래서 말하지 않은 곳이 바뀔 수 없다.
 * 승인, 영상 만들기, 유튜브 올리기, 작업 중단은 도구가 없다: 사람이 단추로 한다.
 */
export const CHAT_SERVER = 'chat';
export const CHAT_TOOLS = [
  'read_stage',
  'read_episode',
  'edit_plan',
  'edit_script',
  'edit_scenes',
  'edit_episode',
  'continue_after_job',
] as const;
export type ChatToolName = (typeof CHAT_TOOLS)[number];

export function chatToolName(name: ChatToolName): string {
  return `mcp__${CHAT_SERVER}__${name}`;
}

export interface ChatToolContext {
  readonly projectId: number;
  readonly jobId: number;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly stages: StageService;
  readonly episodes: EpisodeService;
  /** 이 차례를 그 작업이 끝난 뒤 다시 한다. 그 작업의 제목을 돌려준다. */
  readonly waitFor: (jobId: number) => string;
  /** 고친 것을 알린다(채팅 답에 붙는다). */
  readonly onChange: (change: ChatChange) => void;
  /** 고친 편(차례가 끝나면 다시 만든다). */
  readonly editedEpisodes: Set<number>;
}

const STAGE_SCREENS: Readonly<Record<StageName, ProjectScreen>> = { PLAN: 'plan', SCRIPT: 'script', SCENES: 'scenes' };

export function createChatServer(ctx: ChatToolContext): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({ name: CHAT_SERVER, version: '1.0.0', alwaysLoad: true, tools: [...stageTools(ctx), ...episodeTools(ctx)] });
}

function stageTools(ctx: ChatToolContext) {
  return [
    tool(
      'read_stage',
      '기획, 대본, 장면의 현재 버전 전문(JSON)을 읽는다. 답하거나 고치기 전에 부른다(사람이 화면에서 고쳤을 수 있다).',
      { stage: z.enum(STAGES) },
      ({ stage }) =>
        guard('read_stage', '읽은 것', () => {
          const row = currentOf(ctx, stage);
          return `${STAGE_LABELS[stage]} v${row.version}(${row.status})\n${JSON.stringify(row.data)}`;
        }),
    ),
    tool(
      'edit_plan',
      '기획의 일부만 고친다. 바꿀 칸만 준다. 구성은 id 로 가리키고 그 안에서도 바꿀 칸만 준다. 구성을 더하거나 빼지는 못한다.',
      {
        title: text(120).optional(),
        audience: text(300).optional(),
        goal: text(500).optional(),
        durationSec: z.number().int().min(10).max(7200).optional().describe('영상 길이(초)'),
        tone: text(200).optional(),
        keyMessages: z.array(text(300)).min(1).max(10).optional().describe('바꾸면 전체 목록을 준다'),
        sections: z
          .array(planSectionShape.partial().extend({ id: sectionId }))
          .max(30)
          .optional()
          .describe('바꿀 구성만'),
      },
      (args) =>
        guard('edit_plan', '기획', () => {
          const before = currentOf(ctx, 'PLAN').data as PlanData;
          const edited = editPlan(before, args);
          for (const s of args.sections ?? []) {
            checkRefs(ctx, s.materials ?? []);
          }
          const total = (p: PlanData) => p.sections.reduce((sum, s) => sum + s.seconds, 0);
          if (edited.data.durationSec !== before.durationSec || total(edited.data) !== total(before)) {
            checkTarget(ctx.projects.get(ctx.projectId).targetSec, edited.data.durationSec, total(edited.data));
          }
          return `${saveStage(ctx, 'PLAN', edited)} 구성 합계 ${formatSeconds(total(edited.data))} / 길이 ${formatSeconds(edited.data.durationSec)}.`;
        }),
    ),
    tool(
      'edit_script',
      '대본의 일부만 고친다. 바꿀 구성만 id 로 가리키고, 그 안에서도 바꿀 칸만 준다. 내레이션을 바꾸면 그 구성의 전문을 준다.',
      {
        sections: z
          .array(scriptSectionShape.partial().extend({ id: sectionId }))
          .min(1)
          .max(30),
      },
      ({ sections }) =>
        guard('edit_script', '대본', () => {
          const { data, items } = editScript(currentOf(ctx, 'SCRIPT').data as ScriptData, sections as ScriptPatch);
          const script = timeScript(data, ctx.projects.get(ctx.projectId).speechRate ?? CHARS_PER_SECOND);
          const over = script.sections.filter((s) => s.overflow && sections.some((e) => e.id === s.id));
          const saved = saveStage(ctx, 'SCRIPT', { data: script, items });
          return over.length === 0
            ? saved
            : `${saved} 넘침: ${over.map((s) => `${s.id}(읽는 시간 ${s.readingSec}초 > ${s.seconds}초)`).join(', ')}. 줄이거나 초를 늘려 다시 고치세요.`;
        }),
    ),
    tool(
      'edit_scenes',
      '장면 목록의 일부만 고친다: 고치기(edit), 빼기(remove), 넣기(insert). 번호는 모두 현재 버전의 번호다. 빼거나 넣으면 서버가 번호를 다시 매긴다.',
      {
        edit: z
          .array(sceneShape.partial().extend({ no: z.number().int().describe('고칠 장면 번호') }))
          .max(200)
          .optional()
          .describe('바꿀 장면과 바꿀 칸만'),
        remove: z.array(z.number().int()).max(200).optional().describe('뺄 장면 번호'),
        insert: z
          .array(z.object({ after: z.number().int().min(0).describe('이 번호 뒤에(0 이면 맨 앞)'), scene: sceneShape.omit({ no: true }) }))
          .max(50)
          .optional(),
      },
      (args) =>
        guard('edit_scenes', '장면', () => {
          const edited = editScenes(currentOf(ctx, 'SCENES').data as ScenesData, args);
          const touched: Partial<Scene>[] = [...(args.edit ?? []), ...(args.insert ?? []).map((i) => i.scene)];
          checkRefs(
            ctx,
            touched.flatMap((s): readonly PageRef[] => s.sources ?? []),
          );
          const { known } = scriptSectionsOf({ projectId: ctx.projectId, stage: 'SCENES', stages: ctx.stages }, []);
          const unknown = touched.map((s) => s.sectionId).find((id) => id != null && !known.includes(id));
          if (unknown !== undefined) {
            throw new ToolInputError(`구성 id ${unknown} 이(가) 승인된 대본에 없습니다. 있는 id: ${known.join(', ')}.`);
          }
          return `${saveStage(ctx, 'SCENES', edited)} 장면 ${edited.data.scenes.length}개, 모두 ${formatSeconds(edited.data.totalSec)}.`;
        }),
    ),
    tool(
      'continue_after_job',
      '고치려는 것이 도는 작업 때문에 막혔을 때, 그 작업이 끝나면 사람의 이번 말을 저절로 다시 하게 한다. 부른 뒤에는 기다린다고 짧게 답하고 끝낸다.',
      { jobId: z.number().int().describe('기다릴 작업 번호(시스템 프롬프트의 「도는 작업」)') },
      ({ jobId }) =>
        guard(
          'continue_after_job',
          '기다림',
          () => `「${ctx.waitFor(jobId)}」이 끝나면 이번 말을 다시 합니다. 사람이 채팅에서 그만둘 수 있습니다.`,
        ),
    ),
  ];
}

function episodeTools(ctx: ChatToolContext) {
  return [
    tool(
      'read_episode',
      '영상 하나의 대본과 화면 설계(JSON)를 읽는다. sceneIds 를 주면 그 장면만 읽는다.',
      { number: z.number().int().min(1).describe('영상 번호(재생목록의 차례)'), sceneIds: z.array(z.string()).max(40).optional() },
      ({ number, sceneIds }) =>
        guard('read_episode', '읽은 것', () => {
          const row = episodeOf(ctx, number);
          if (row.visual === null) {
            throw new ToolInputError(`${number}번 영상은 아직 대본, 화면이 없습니다(${row.status}).`);
          }
          const scenes = sceneIds === undefined ? row.visual.scenes : row.visual.scenes.filter((s) => sceneIds.includes(s.id));
          if (scenes.length === 0) {
            throw new ToolInputError(`그런 장면이 없습니다. 있는 id: ${row.visual.scenes.map((s) => s.id).join(', ')}.`);
          }
          return `${number}번 영상 「${row.visual.title}」(${row.status}, 목표 ${formatSeconds(row.targetSec)})\n${JSON.stringify(scenes)}`;
        }),
    ),
    tool(
      'edit_episode',
      '영상 하나의 일부 장면만 고친다. 고칠 장면은 같은 id 로 장면 전체를 준다(replace). 말하지 않은 장면은 그대로 둔다. ' +
        '이 차례가 끝나면 서버가 영상을 다시 만든다.',
      {
        number: z.number().int().min(1).describe('영상 번호(재생목록의 차례)'),
        title: text(80).optional().describe('영상 제목(제목 화면)'),
        replace: z.array(sceneSchema).max(40).optional().describe('같은 id 의 장면을 이것으로 바꾼다'),
        remove: z.array(z.string()).max(40).optional().describe('뺄 장면 id'),
        insert: z
          .array(z.object({ after: z.string().nullable().describe('이 장면 id 뒤에(null 이면 맨 앞)'), scene: sceneSchema }))
          .max(20)
          .optional(),
      },
      ({ number, ...patch }) =>
        guard('edit_episode', '화면 설계', () => {
          const row = ctx.episodes.editable(episodeOf(ctx, number).id);
          const { data, items } = editEpisode(row.visual, patch);
          const problems = [...checkVisual(data), ...lengthProblem(ctx, row, data)];
          if (problems.length > 0) {
            throw new ToolInputError(`저장하지 않았습니다. 고칠 것:\n- ${problems.join('\n- ')}`);
          }
          ctx.episodes.editVisual(row.id, data);
          ctx.editedEpisodes.add(row.id);
          ctx.onChange({ 
            label: `영상 「${row.title}」`,
            items,
            ...(row.source === 'SCRIPT' ? { screen: 'finish' } : { screen: 'video', episodeId: row.id }),
          });
          const next = ctx.projects.get(ctx.projectId).approveScripts
            ? '대본 승인을 켜 두어서, 사람이 제작 화면에서 승인해야 합니다.'
            : '이 차례가 끝나면 영상을 다시 만듭니다.';
          const uploaded = row.youtubeId === null ? '' : ' 유튜브에 올린 영상은 그대로이니, 새 영상은 사람이 다시 올려야 합니다.';
          return `${number}번 영상을 고쳤습니다(${items.join(', ')}). ${next}${uploaded}`;
        }),
    ),
  ];
}

function currentOf(ctx: ChatToolContext, stage: StageName): StageOutputRow {
  const row = ctx.stages.current(ctx.projectId, stage);
  if (row === null) {
    throw new ToolInputError(`아직 ${STAGE_LABELS[stage]} 버전이 없습니다.`);
  }
  return row;
}

function saveStage(ctx: ChatToolContext, stage: StageName, { data, items }: Edited<StageData>): string {
  const row = ctx.stages.saveFromChat(ctx.projectId, stage, ctx.jobId, data);
  ctx.onChange({ label: `${STAGE_LABELS[stage]} v${row.version}`, items, screen: STAGE_SCREENS[stage] });
  const later = STAGES.slice(STAGES.indexOf(stage) + 1).filter((s) => ctx.stages.current(ctx.projectId, s) !== null);
  const stale =
    later.length === 0
      ? ''
      : ` 뒤 단계(${later.map((s) => STAGE_LABELS[s]).join(', ')})는 옛 내용이라, 승인하면 다음 단계를 새로 만듭니다.`;
  return `${STAGE_LABELS[stage]}(v${row.version})으로 저장했습니다(${items.join(', ')}). 사람의 승인을 기다립니다.${stale}`;
}

function episodeOf(ctx: ChatToolContext, number: number): EpisodeRow {
  const list = ctx.episodes.list(ctx.projectId);
  const row = list[number - 1];
  if (row === undefined) {
    throw new ToolInputError(list.length === 0 ? '만든 영상이 아직 없습니다.' : `${number}번 영상이 없습니다(1~${list.length}).`);
  }
  return row;
}

/** 편 길이: 목표에서 벗어나 있고 이번 수정이 더 멀어지게 했을 때만 막는다(이미 벗어난 편의 다른 곳도 고칠 수 있게). */
function lengthProblem(ctx: ChatToolContext, row: EpisodeRow & { visual: EpisodeVisual }, after: EpisodeVisual): string[] {
  const rate = ctx.projects.get(ctx.projectId).speechRate ?? CHARS_PER_SECOND;
  const secondsOf = (v: EpisodeVisual) => visualSeconds(v, rate);
  const now = secondsOf(after);
  const off = (v: EpisodeVisual) => Math.abs(secondsOf(v) - row.targetSec);
  const inside = now >= row.targetSec * LENGTH_RANGE.min && now <= row.targetSec * LENGTH_RANGE.max;
  if (inside || off(after) <= off(row.visual)) {
    return [];
  }
  return [
    `영상이 어림 ${formatSeconds(Math.round(now))}가 됩니다. 이 편의 목표 ${formatSeconds(row.targetSec)}의 40~135% 안으로 맞추세요.`,
  ];
}
