import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { PROJECT_NAME_MAX_CHARS } from '../api/limits.ts';
import type { TopicService } from '../topic/topic-service.ts';
import { guard, ToolInputError } from './tool-checks.ts';

/** 주제 후보 찾기의 맞춤 도구 하나(앱 안 MCP 서버 `ideas`). */

export const IDEA_SERVER = 'ideas';
export const IDEA_TOOL = `mcp__${IDEA_SERVER}__save_ideas`;
/** 한 번에 남기는 후보의 수. */
export const IDEAS_MAX = 5;

export interface IdeaToolContext {
  readonly topics: TopicService;
  /** 이미 다뤘거나 후보에 있는 주제의 제목. */
  readonly known: readonly string[];
  readonly onSaved: (count: number) => void;
}

const same = (title: string) => title.replace(/\s+/g, '').toLowerCase();

export function createIdeaServer(ctx: IdeaToolContext): McpSdkServerConfigWithInstance {
  let saved = false;
  const save = tool(
    'save_ideas',
    '다음 영상의 주제 후보를 한 번 기록한다. 사람이 보고 고른다.',
    {
      ideas: z
        .array(
          z.object({
            title: z.string().trim().min(1).max(PROJECT_NAME_MAX_CHARS).describe('영상 주제(제목처럼 짧게)'),
            note: z.string().trim().min(1).max(450).describe('다룰 내용과 대상 1~3문장'),
            evidence: z.string().trim().min(1).max(450).describe('이 주제를 고른 근거: 어느 영상의 어떤 숫자, 또는 찾아본 주소'),
          }),
        )
        .min(1)
        .max(IDEAS_MAX),
    },
    ({ ideas }) =>
      guard('save_ideas', '주제 후보', () => {
        if (saved) {
          throw new ToolInputError('이미 저장했습니다. 짧게 답하고 끝내세요.');
        }
        const titles = [...ctx.known.map(same)];
        for (const { title } of ideas) {
          if (titles.includes(same(title))) {
            throw new ToolInputError(`저장하지 않았습니다. 「${title}」은(는) 이미 있는 주제입니다. 다른 주제로 바꾸세요.`);
          }
          titles.push(same(title));
        }
        // 앞에 적은 것이 위에 보이게 거꾸로 넣는다(목록은 새것부터다)
        for (const i of ideas.toReversed()) {
          ctx.topics.add({ title: i.title, note: `${i.note}\n근거: ${i.evidence}` }, 'CLAUDE');
        }
        saved = true;
        ctx.onSaved(ideas.length);
        return `후보 ${ideas.length}개를 저장했습니다.`;
      }),
  );
  return createSdkMcpServer({ name: IDEA_SERVER, version: '1.0.0', tools: [save] });
}
