import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { z } from 'zod';

import { EPISODE_MAX_SEC, EPISODE_MIN_SEC, EPISODES_MAX } from '../api/lecture.ts';
import { countChars } from '../api/reading.ts';
import { NotFoundError } from '../errors.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { checkVisual } from '../render/visual-check.ts';
import { episodeVisualSchema } from '../render/visual-schema.ts';
import { formatSeconds } from '../stage/markdown.ts';
import { ToolInputError } from './tool-checks.ts';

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

/** 내레이션 길이가 목표 길이에서 이만큼(비율)까지 벗어나도 받는다. */
export const LENGTH_SLACK = 0.35;

export interface LectureToolContext {
  readonly projectId: number;
  readonly jobId: number;
  /** 편 작업의 편. 주제 나누기면 null. */
  readonly episodeId: number | null;
  /** 말하기 속도(초당 글자, 공백 제외). 내레이션 길이 어림에 쓴다. */
  readonly charsPerSec: number;
  readonly episodes: EpisodeService;
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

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
              targetSec: z.number().int().min(EPISODE_MIN_SEC).max(EPISODE_MAX_SEC).describe('목표 길이(초), 10분 안팎'),
            }),
          )
          .min(1)
          .max(EPISODES_MAX),
      },
      (args) =>
        guard('save_topics', () => {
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
        guard('save_episode_visual', () => {
          if (ctx.episodeId === null) {
            throw new ToolInputError('이 작업은 주제 나누기입니다. 화면 설계는 편 작업에서 저장합니다.');
          }
          const visual = episodeVisualSchema.parse(args);
          const problems = checkVisual(visual);
          const row = ctx.episodes.get(ctx.episodeId);
          const chars = countChars(visual.scenes.flatMap((s) => s.beats.map((b) => b.say)).join(''));
          const seconds = chars / ctx.charsPerSec;
          const min = row.targetSec * (1 - LENGTH_SLACK);
          const max = row.targetSec * (1 + LENGTH_SLACK);
          if (seconds < min || seconds > max) {
            problems.push(
              `내레이션이 ${chars}자로 어림 ${formatSeconds(Math.round(seconds))}입니다. 목표 ${formatSeconds(row.targetSec)}에 맞게 ` +
                `${Math.round(min * ctx.charsPerSec)}~${Math.round(max * ctx.charsPerSec)}자(공백 제외)로 고치세요.`,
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

/** `video-tools.ts` 의 `guard` 와 같은 규칙: 입력 오류는 이유를, 그 밖은 로그에 남기고 사람이 읽을 이유만 준다. */
async function guard(name: LectureToolName, work: () => string): Promise<ToolResult> {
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
