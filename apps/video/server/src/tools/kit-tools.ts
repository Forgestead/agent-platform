import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { YT_TITLE_MAX } from '../api/lecture.ts';
import {
  KIT_CHOICES,
  KIT_DESCRIPTION_MAX,
  type KitPart,
  tagsProblem,
  thumbTextProblem,
  type ThumbnailDesign,
  type TitleChoice,
} from '../api/publish-kit.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import { guard, ToolInputError } from './tool-checks.ts';

/** 공개 준비의 맞춤 도구 하나(앱 안 MCP 서버 `publish`). 바탕 장면이 있는지와 유튜브의 한계를 서버가 본다. */

export const KIT_SERVER = 'publish';
export const KIT_TOOL = `mcp__${KIT_SERVER}__save_publish_kit`;

/** Claude 가 남긴 것. 다시 만들 부분만 들어 있다. */
export interface KitDraft {
  readonly thumbnails: readonly (ThumbnailDesign & { readonly why: string })[] | null;
  readonly titles: readonly TitleChoice[] | null;
  readonly description: string | null;
  readonly tags: readonly string[] | null;
}

export interface KitToolContext {
  readonly part: KitPart;
  /** 썸네일의 바탕. 완성 파일을 넣은 편이면 null(썸네일을 받지 않는다). */
  readonly visual: EpisodeVisual | null;
  readonly save: (draft: KitDraft) => void;
}

const line = (max: number) => z.string().trim().min(1).max(max);
const why = line(120).describe('이 후보를 권하는 이유 한 문장(사람에게 보인다)');

const FIELDS = {
  thumbnails: z
    .array(
      z.object({
        text: line(60).describe('썸네일 문구. 줄바꿈(\\n)으로 두 줄까지, 한 줄 10자까지. **강조**할 낱말을 감싼다'),
        sceneId: line(80).describe('바탕으로 쓸 장면 id'),
        beat: z.number().int().min(1).describe('그 장면의 몇 번째 박자인가(1부터)'),
        why,
      }),
    )
    .length(KIT_CHOICES),
  titles: z.array(z.object({ title: line(YT_TITLE_MAX), why })).length(KIT_CHOICES),
  description: line(KIT_DESCRIPTION_MAX).describe('유튜브 설명의 본문. 챕터와 AI 표시는 서버가 뒤에 붙인다'),
  tags: z.array(line(60)).min(3),
};

export function createKitServer(ctx: KitToolContext): McpSdkServerConfigWithInstance {
  const thumbs = ctx.visual !== null && ctx.part !== 'titles';
  const shape = {
    ...(thumbs ? { thumbnails: FIELDS.thumbnails } : {}),
    ...(ctx.part === 'thumbnails' ? {} : { titles: FIELDS.titles }),
    ...(ctx.part === 'all' ? { description: FIELDS.description, tags: FIELDS.tags } : {}),
  };
  const save = tool('save_publish_kit', '유튜브에 올릴 썸네일, 제목, 설명, 태그의 후보를 한 번 기록한다.', shape, (input) =>
    guard('save_publish_kit', '공개 준비', () => {
      const args = input as Partial<z.infer<z.ZodObject<typeof FIELDS>>>;
      const problems: string[] = [];
      for (const [i, t] of (args.thumbnails ?? []).entries()) {
        const problem = thumbTextProblem(t.text);
        if (problem !== null) {
          problems.push(`썸네일 ${i + 1}: ${problem}`);
        }
        if (ctx.visual?.scenes.find((s) => s.id === t.sceneId)?.beats[t.beat - 1] === undefined) {
          problems.push(`썸네일 ${i + 1}: 장면 「${t.sceneId}」의 박자 ${t.beat} 가 없습니다.`);
        }
      }
      const titles = args.titles?.map((t) => t.title) ?? [];
      if (new Set(titles).size < titles.length) {
        problems.push('제목 후보가 겹칩니다.');
      }
      const tags = args.tags === undefined ? null : [...new Set(args.tags.map((t) => t.replace(/^#/, '')))];
      const tagProblem = tags === null ? null : tagsProblem(tags);
      if (tagProblem !== null) {
        problems.push(tagProblem);
      }
      if (problems.length > 0) {
        throw new ToolInputError(`저장하지 않았습니다. 고칠 것:\n- ${problems.join('\n- ')}`);
      }
      ctx.save({
        thumbnails: args.thumbnails ?? null,
        titles: args.titles ?? null,
        description: args.description ?? null,
        tags,
      });
      return '공개 준비를 저장했습니다.';
    }),
  );
  return createSdkMcpServer({ name: KIT_SERVER, version: '1.0.0', tools: [save] });
}
