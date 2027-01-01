import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { countChars } from '../api/reading.ts';
import {
  type Audience,
  AUDIENCE_KINDS,
  classOrderTitle,
  plainSentences,
  STORY_TITLE_MAX,
  STORY_TITLES,
  type StoryDraft,
} from '../api/story.ts';
import { hasQuote } from '../check/check-text.ts';
import { formatSeconds } from '../stage/markdown.ts';
import { guard, ToolInputError } from './tool-checks.ts';

/** 이야기를 짜는 작업과 시청자 점검의 맞춤 도구(앱 안 MCP 서버 `story`, `audience`). 작업마다 하나만 준다. */

export const STORY_SERVER = 'story';
export const STORY_TOOL = `mcp__${STORY_SERVER}__save_story`;
export const AUDIENCE_SERVER = 'audience';
export const AUDIENCE_TOOL = `mcp__${AUDIENCE_SERVER}__save_audience`;

/** 말을 읽는 시간이 목표의 이 비율 안이면 받는다. 화면만 보이는 시간은 뒤에서 더해진다. */
const SPOKEN_RANGE = { min: 0.35, max: 1.1 } as const;

const line = (max: number) => z.string().trim().min(1).max(max);

function reject(problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new ToolInputError(`저장하지 않았습니다. 고칠 것:\n- ${problems.join('\n- ')}`);
  }
}

export interface StoryToolContext {
  readonly targetSec: number;
  readonly charsPerSec: number;
  readonly save: (draft: StoryDraft) => void;
}

export function createStoryServer(ctx: StoryToolContext): McpSdkServerConfigWithInstance {
  const save = tool(
    'save_story',
    '이 편의 이야기(제목 후보, 질문, 반전, 결론, 말)를 기록한다. 서버가 제목과 길이를 검사해 고칠 것을 돌려준다.',
    {
      question: line(200).describe('영상이 끝까지 붙들 물음 하나'),
      twist: line(300).nullable().describe('시청자의 짐작과 다른 사실. 어울리는 것이 없으면 null'),
      answer: line(300).describe('질문의 답 한 문장'),
      titles: z
        .array(z.object({ title: line(STORY_TITLE_MAX), why: line(120).describe('이 제목을 권하는 이유 한 문장(사람에게 보인다)') }))
        .length(STORY_TITLES),
      parts: z
        .array(
          z.object({
            id: z
              .string()
              .regex(/^[a-z][a-z0-9-]{0,39}$/)
              .describe('영문 소문자로 시작하는 짧은 이름'),
            show: line(300).describe('그동안 화면에서 벌어지는 일'),
            say: line(1200).describe('소리 내어 읽을 말'),
          }),
        )
        .min(4)
        .max(14),
    },
    (draft) =>
      guard('save_story', '이야기', () => {
        const titles = draft.titles.map((t) => t.title);
        const ids = draft.parts.map((p) => p.id);
        const seconds = countChars(draft.parts.map((p) => p.say).join('')) / ctx.charsPerSec;
        const plain = draft.parts.flatMap((p) => plainSentences(p.say).map((s) => `${p.id} 「${s}」`));
        const min = ctx.targetSec * SPOKEN_RANGE.min;
        const max = ctx.targetSec * SPOKEN_RANGE.max;
        reject([
          ...(new Set(titles).size < titles.length ? ['제목 후보가 겹칩니다.'] : []),
          ...titles.filter(classOrderTitle).map((t) => `제목 「${t}」에서 주차나 강의 번호를 빼세요.`),
          ...(new Set(ids).size < ids.length ? ['덩이 id 가 겹칩니다.'] : []),
          ...(plain.length > 0 ? [`존댓말로 바꾸세요: ${plain.slice(0, 10).join(', ')}`] : []),
          ...(seconds < min || seconds > max
            ? [
                `말을 읽는 시간이 어림 ${formatSeconds(Math.round(seconds))}입니다. ${formatSeconds(Math.round(min))}~${formatSeconds(Math.round(max))} 안으로 고치세요.`,
              ]
            : []),
        ]);
        ctx.save(draft);
        return `이야기를 저장했습니다(덩이 ${ids.length}개, 읽는 시간 어림 ${formatSeconds(Math.round(seconds))}).`;
      }),
  );
  return createSdkMcpServer({ name: STORY_SERVER, version: '1.0.0', tools: [save] });
}

export type AudienceResult = Omit<Audience, 'fixed'>;

export function createAudienceServer(draft: StoryDraft, done: (result: AudienceResult) => void): McpSdkServerConfigWithInstance {
  const save = tool(
    'save_audience',
    '시청자로서 본 결과를 한 번 기록한다. 나갈 곳이 없으면 findings 는 빈 목록이다.',
    {
      summary: line(400).describe('영상이 무엇을 물었고 어떤 답을 들었는지, 끝까지 볼 것 같은지 1~2문장(존댓말)'),
      findings: z
        .array(
          z.object({
            part: line(60).describe('덩이 id'),
            quote: line(300).describe('나가고 싶어진 말(있는 그대로 짧게)'),
            kind: z.enum(AUDIENCE_KINDS),
            reason: line(300).describe('왜 나가고 싶은지'),
            suggestion: line(300).describe('어떻게 바뀌면 계속 보겠는지'),
          }),
        )
        .max(8),
    },
    (result) =>
      guard('save_audience', '시청자 점검', () => {
        reject(
          result.findings.flatMap((f) => {
            const part = draft.parts.find((p) => p.id === f.part);
            if (part === undefined) {
              return [`덩이 「${f.part}」이(가) 없습니다. 있는 id: ${draft.parts.map((p) => p.id).join(', ')}`];
            }
            return hasQuote({ id: part.id, name: part.id, narration: part.say, screen: part.show }, f.quote)
              ? []
              : [`${f.part} 에 「${f.quote}」라는 글이 없습니다. 있는 그대로 옮기세요.`];
          }),
        );
        done(result);
        return '시청자 점검을 저장했습니다.';
      }),
  );
  return createSdkMcpServer({ name: AUDIENCE_SERVER, version: '1.0.0', tools: [save] });
}
