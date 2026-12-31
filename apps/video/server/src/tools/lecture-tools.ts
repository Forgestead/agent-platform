import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { EPISODE_MAX_SEC, EPISODE_MIN_SEC, EPISODES_MAX } from '../api/lecture.ts';
import { countChars } from '../api/reading.ts';
import type { ReviewFinding } from '../api/review.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { GAP_SEC } from '../render/timeline.ts';
import { checkVisual } from '../render/visual-check.ts';
import { episodeVisualSchema } from '../render/visual-schema.ts';
import { repairProblems } from '../review/review-prompt.ts';
import { formatSeconds } from '../stage/markdown.ts';
import { guard, ToolInputError } from './tool-checks.ts';

/**
 * 강의 영상의 맞춤 도구 둘(앱 안 MCP 서버 `lecture`). 주제 나누기는 `save_topics`, 편 작업은 `save_episode_visual` 만 받는다.
 * 검사에 걸리면 이유를 `isError` 로 돌려줘 Claude 가 고쳐 다시 부르게 한다(던지지 않는다).
 */

export const LECTURE_SERVER = 'lecture';
export const LECTURE_TOOLS = ['save_topics', 'save_episode_visual'] as const;
export type LectureToolName = (typeof LECTURE_TOOLS)[number];

export function lectureToolName(name: LectureToolName): string {
  return `mcp__${LECTURE_SERVER}__${name}`;
}

/** 어림 길이가 목표의 이 비율 안이면 받는다. 말을 줄이고 그림으로 보여 주는 영상이라 짧은 쪽은 넉넉히 받는다. */
export const LENGTH_RANGE = { min: 0.4, max: 1.35 } as const;

/** 영상의 어림 길이(초): 읽는 시간에 그림만 보여 주는 시간과 박자 사이 틈을 더한다. */
export function visualSeconds(visual: EpisodeVisual, charsPerSec: number): number {
  const beats = visual.scenes.flatMap((s) => s.beats);
  return beats.reduce((n, b) => n + countChars(b.say) / charsPerSec + (b.hold ?? 0) + GAP_SEC, 0);
}

export interface LectureToolContext {
  readonly projectId: number;
  readonly jobId: number;
  /** 편 작업의 편. 주제 나누기면 null. */
  readonly episodeId: number | null;
  /** 말하기 속도(초당 글자, 공백 제외). 내레이션 길이 어림에 쓴다. */
  readonly charsPerSec: number;
  readonly episodes: EpisodeService;
  /** 영상 검증의 지적을 반영하는 작업이면 그 지적. 다른 장면과 내레이션은 바꾸지 못한다. */
  readonly repair?: readonly ReviewFinding[] | undefined;
}

const line = (max: number) => z.string().trim().min(1).max(max);

export function createLectureServer(ctx: LectureToolContext, names: readonly LectureToolName[]): McpSdkServerConfigWithInstance {
  const all = {
    save_topics: tool(
      'save_topics',
      `강의 노트를 주제별 편으로 나눈 목록을 기록한다(편 ${EPISODES_MAX}개까지, 순서대로). 편마다 제목, 목표, 다룰 노트 절 제목, 목표 길이(초).`,
      {
        episodes: z
          .array(
            z.object({
              title: line(80).describe('유튜브 제목으로도 쓸 편 제목'),
              goal: line(300).describe('이 편을 보면 알게 되는 것(1~2문장)'),
              covers: z.array(line(120)).min(1).max(20).describe('다룰 노트 절 제목(노트에 있는 글 그대로)'),
              targetSec: z.number().int().min(EPISODE_MIN_SEC).max(EPISODE_MAX_SEC).describe('목표 길이(초), 5분 안팎'),
            }),
          )
          .min(1)
          .max(EPISODES_MAX),
      },
      (args) =>
        guard('save_topics', SAVES.save_topics, () => {
          if (ctx.episodeId !== null) {
            throw new ToolInputError('이 작업은 편 작업입니다. 주제 목록은 저장하지 않습니다.');
          }
          const titles = args.episodes.map((e) => e.title);
          const dup = titles.find((t, i) => titles.indexOf(t) !== i);
          if (dup !== undefined) {
            throw new ToolInputError(`편 제목 「${dup}」이 겹칩니다. 편마다 다른 제목을 주세요.`);
          }
          const rows = ctx.episodes.replaceTopics(ctx.projectId, args.episodes);
          const total = rows.reduce((n, r) => n + r.targetSec, 0);
          return `편 ${rows.length}개를 저장했습니다(목표 합계 ${formatSeconds(total)}).`;
        }),
    ),
    save_episode_visual: tool(
      'save_episode_visual',
      '이 편의 대본과 화면 설계(장면, 요소, 박자)를 기록한다. 서버가 참조, 자리, 겹침, 글 넘침, 길이를 검사해 고칠 것을 돌려준다.',
      episodeVisualSchema.shape,
      (args) =>
        guard('save_episode_visual', SAVES.save_episode_visual, () => {
          if (ctx.episodeId === null) {
            throw new ToolInputError('이 작업은 주제 나누기입니다. 화면 설계는 편 작업에서 저장합니다.');
          }
          const visual = episodeVisualSchema.parse(args);
          const problems = checkVisual(visual);
          const row = ctx.episodes.get(ctx.episodeId);
          if (ctx.repair !== undefined && row.visual !== null) {
            problems.push(...repairProblems(row.visual, visual, ctx.repair));
          }
          const chars = countChars(visual.scenes.flatMap((s) => s.beats.map((b) => b.say)).join(''));
          const seconds = visualSeconds(visual, ctx.charsPerSec);
          const min = row.targetSec * LENGTH_RANGE.min;
          const max = row.targetSec * LENGTH_RANGE.max;
          if (seconds < min || seconds > max) {
            problems.push(
              `영상이 어림 ${formatSeconds(Math.round(seconds))}입니다(내레이션 ${chars}자). 목표 ${formatSeconds(row.targetSec)}의 ` +
                `${formatSeconds(Math.round(min))}~${formatSeconds(Math.round(max))} 안으로 고치세요.`,
            );
          }
          if (problems.length > 0) {
            throw new ToolInputError(`저장하지 않았습니다. 고칠 것:\n- ${problems.join('\n- ')}`);
          }
          ctx.episodes.saveVisual(row.id, visual);
          const beats = visual.scenes.reduce((n, s) => n + s.beats.length, 0);
          return `${row.number}편 화면 설계를 저장했습니다(장면 ${visual.scenes.length}개, 박자 ${beats}개, 내레이션 ${chars}자, 어림 ${formatSeconds(Math.round(seconds))}).`;
        }),
    ),
  } as const;
  return createSdkMcpServer({ name: LECTURE_SERVER, version: '1.0.0', tools: names.map((n) => all[n]) });
}

const SAVES: Readonly<Record<LectureToolName, string>> = { save_topics: '주제 목록', save_episode_visual: '화면 설계' };
