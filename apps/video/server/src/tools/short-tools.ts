import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { YT_TITLE_MAX } from '../api/lecture.ts';
import type { TitleChoice } from '../api/publish-kit.ts';
import { countChars } from '../api/reading.ts';
import { SHORT_SAY_MAX, SHORT_SEC, SHORT_TITLES } from '../api/short.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import { DONE_AT, fitMotion, RUSH_MAX } from '../render/motion.ts';
import { buildTimeline } from '../render/timeline.ts';
import { checkVisual } from '../render/visual-check.ts';
import { beatSchema } from '../render/visual-schema.ts';
import { visualSeconds } from './lecture-tools.ts';
import { guard, ToolInputError } from './tool-checks.ts';

/** 쇼츠의 맞춤 도구 하나(앱 안 MCP 서버 `shorts`). 본편의 3D 장면을 골라 새 말과 샷을 붙인다. */

export const SHORT_SERVER = 'shorts';
export const SHORT_TOOL = `mcp__${SHORT_SERVER}__save_short`;

export interface ShortDraft {
  readonly visual: EpisodeVisual;
  /** 박자 차례대로의 설명 한 줄. */
  readonly notes: readonly string[];
  readonly titles: readonly TitleChoice[];
  /** 장면마다 바탕이 된 본편의 장면 id. */
  readonly sceneIds: readonly string[];
}

export interface ShortToolContext {
  /** 본편의 화면 설계. */
  readonly visual: EpisodeVisual;
  readonly charsPerSec: number;
  /** 세로로 찍어 겹친 글을 찾는다. */
  readonly look: (visual: EpisodeVisual) => Promise<readonly string[]>;
  readonly save: (draft: ShortDraft) => void;
}

/** 겹친 글을 이만큼 고쳐도 남으면 그대로 둔다. 사람이 업로드 전에 본다. */
const LOOKS_MAX = 2;

const line = (max: number) => z.string().trim().min(1).max(max);

const shape = {
  titles: z
    .array(z.object({ title: line(YT_TITLE_MAX), why: line(120).describe('이 제목을 권하는 이유 한 문장(사람에게 보인다)') }))
    .length(SHORT_TITLES),
  scenes: z
    .array(
      z.object({
        sceneId: line(80).describe('본편의 3D 장면 id'),
        beats: z
          .array(
            beatSchema.pick({ shot: true, overlay: true, hold: true }).extend({
              say: line(SHORT_SAY_MAX).describe('말 한 문장. 읽는 그대로 쓴다'),
              note: line(40).describe('이 대목이 하는 일(사람에게 보인다. 예: 첫 문장에서 바로 묻습니다)'),
            }),
          )
          .min(1)
          .max(4),
      }),
    )
    .min(2)
    .max(8),
};

/** 본편의 장면을 새 박자로 옮긴다. 없는 장면이나 평면 장면을 가리키면 이유를 돌려준다. */
function assemble(main: EpisodeVisual, scenes: z.infer<typeof shape.scenes>): { visual: EpisodeVisual; problems: string[] } {
  const problems: string[] = [];
  const made = scenes.flatMap((s, i) => {
    const world = main.scenes.find((m) => m.id === s.sceneId)?.world ?? null;
    if (world === null) {
      problems.push(`본편에 3D 장면 「${s.sceneId}」가 없습니다.`);
      return [];
    }
    const beats = s.beats.map(({ note: _, ...b }) => ({ ...b, show: [], focus: [], hide: [] }));
    return [{ id: `short-${i + 1}`, heading: null, world, elements: [], beats }];
  });
  const visual = { title: main.title, scenes: made };
  return { visual, problems: problems.length > 0 ? problems : checkVisual(visual, true) };
}

/** 본편에서 길게 보인 움직임이 짧은 박자에 다 들어가지 않는 곳. */
function rushed(visual: EpisodeVisual, charsPerSec: number): string[] {
  const timeline = buildTimeline(
    visual,
    visual.scenes.map((s) => s.beats.map((b) => countChars(b.say) / charsPerSec)),
  );
  return visual.scenes.flatMap((s, i) => {
    const model = s.world?.model ?? null;
    return Object.entries(model === null ? {} : fitMotion(s, model, timeline.scenes[i]!.beats))
      .filter(([, fit]) => fit.speed > RUSH_MAX)
      .map(
        ([shot, { speed, room }]) =>
          `${s.id} 의 샷 ${shot}: 움직임이 끝나는 데 ${(speed * room).toFixed(1)}초가 걸리는데 이 박자에는 ${room.toFixed(1)}초뿐입니다. ` +
          `이 샷을 ${(((speed * room) / RUSH_MAX - room) / DONE_AT).toFixed(1)}초 넘게 늘리세요(말을 늘리거나, hold 를 주거나, 다음 박자의 shot 을 null 로 이어 간다). 아니면 다른 샷을 쓰세요.`,
      );
  });
}

export function createShortServer(ctx: ShortToolContext): McpSdkServerConfigWithInstance {
  let looks = 0;
  const save = tool(
    'save_short',
    '쇼츠의 제목 후보와 장면(본편의 3D 장면, 새 말과 샷)을 기록한다. 서버가 세로 화면으로 찍어 보고 고칠 것을 돌려준다.',
    shape,
    (args) =>
      guard('save_short', '쇼츠', async () => {
        const { visual, problems } = assemble(ctx.visual, args.scenes);
        const seconds = Math.round(visualSeconds(visual, ctx.charsPerSec));
        if (problems.length === 0) {
          if (seconds < SHORT_SEC.min || seconds > SHORT_SEC.max) {
            problems.push(`어림 ${seconds}초입니다. ${SHORT_SEC.min}~${SHORT_SEC.max}초로 맞추세요.`);
          }
          problems.push(...rushed(visual, ctx.charsPerSec));
        }
        if (problems.length === 0 && looks < LOOKS_MAX) {
          looks++;
          problems.push(...(await ctx.look(visual)));
        }
        if (problems.length > 0) {
          throw new ToolInputError(`저장하지 않았습니다. 고칠 것:\n- ${problems.join('\n- ')}`);
        }
        ctx.save({
          visual,
          notes: args.scenes.flatMap((s) => s.beats.map((b) => b.note)),
          titles: args.titles,
          sceneIds: args.scenes.map((s) => s.sceneId),
        });
        return `쇼츠를 저장했습니다(어림 ${seconds}초).`;
      }),
  );
  return createSdkMcpServer({ name: SHORT_SERVER, version: '1.0.0', tools: [save] });
}
