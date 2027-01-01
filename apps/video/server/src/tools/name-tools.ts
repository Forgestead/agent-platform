import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import type { NameIdea } from '../api/playlist.ts';
import { guard, ToolInputError } from './tool-checks.ts';

/** 재생목록 이름 추천의 맞춤 도구 하나(앱 안 MCP 서버 `names`). */

export const NAME_SERVER = 'names';
export const NAME_TOOL = `mcp__${NAME_SERVER}__save_playlist_names`;
export const NAMES_COUNT = 3;
/** 유튜브 목록에서 잘리지 않는 길이. */
const NAME_MAX = 40;
/** 「1주차」, 「3강」처럼 차례만 알리는 말. */
const ORDER_WORD = /\d+\s*(?:주차|강|차시|편|회차)/;

export function createNameServer(onSaved: (ideas: readonly NameIdea[]) => void): McpSdkServerConfigWithInstance {
  let saved = false;
  const save = tool(
    'save_playlist_names',
    `유튜브 재생목록 이름 후보 ${NAMES_COUNT}개를 한 번 기록한다. 사람이 보고 고른다.`,
    {
      names: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(NAME_MAX).describe(`재생목록 이름(${NAME_MAX}자까지)`),
            why: z.string().trim().min(1).max(200).describe('어떤 시청자가 왜 누를지 한 문장'),
          }),
        )
        .length(NAMES_COUNT),
    },
    ({ names }) =>
      guard('save_playlist_names', '재생목록 이름', () => {
        if (saved) {
          throw new ToolInputError('이미 저장했습니다. 짧게 답하고 끝내세요.');
        }
        const bad = names.find((n) => ORDER_WORD.test(n.name) || /[<>]/.test(n.name));
        if (bad !== undefined) {
          throw new ToolInputError(`저장하지 않았습니다. 「${bad.name}」에서 차례 번호와 꺾쇠를 빼세요.`);
        }
        if (new Set(names.map((n) => n.name)).size < names.length) {
          throw new ToolInputError('저장하지 않았습니다. 이름이 겹칩니다.');
        }
        saved = true;
        onSaved(names);
        return '저장했습니다.';
      }),
  );
  return createSdkMcpServer({ name: NAME_SERVER, version: '1.0.0', tools: [save] });
}
