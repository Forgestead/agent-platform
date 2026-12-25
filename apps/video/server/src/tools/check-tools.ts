import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { CHECK_VERDICTS } from '../api/check.ts';
import type { CheckService } from '../check/check-service.ts';
import { type CheckItem, hasQuote } from '../check/check-text.ts';
import { guard, ToolInputError } from './tool-checks.ts';

/** 내용 검증의 맞춤 도구 하나(앱 안 MCP 서버 `check`). 대본에 없는 글을 옮긴 지적은 받지 않는다. */

export const CHECK_SERVER = 'check';
export const CHECK_TOOL = `mcp__${CHECK_SERVER}__save_check`;
export const FINDINGS_MAX = 30;

/** 반영할 지적의 차례 번호(0부터)를 받는 요청 본문. */
export const FINDINGS = z.object({ findings: z.array(z.number().int().min(0)).min(1).max(FINDINGS_MAX) });

export interface CheckToolContext {
  readonly checkId: number;
  readonly items: readonly CheckItem[];
  readonly checks: CheckService;
}

const line = (max: number) => z.string().trim().min(1).max(max);

export function createCheckServer(ctx: CheckToolContext): McpSdkServerConfigWithInstance {
  const save = tool(
    'save_check',
    '대본의 사실을 노트, 자료와 대조한 결과를 한 번 기록한다. 지적이 없으면 findings 는 빈 목록이다.',
    {
      summary: line(400).describe('무엇과 대조했고 결과가 어떤지 1~2문장'),
      findings: z
        .array(
          z.object({
            item: line(100).describe('덩이 id'),
            quote: line(300).describe('문제가 된 글(대본에 있는 그대로)'),
            verdict: z.enum(CHECK_VERDICTS),
            reason: line(500).describe('무엇이 어떻게 다른지'),
            source: line(200).describe('대조한 곳(파일과 절, 쪽). 찾지 못했으면 찾아본 곳'),
            suggestion: line(500).describe('이렇게 고치면 맞는다'),
          }),
        )
        .max(FINDINGS_MAX),
    },
    ({ summary, findings }) =>
      guard('save_check', '검증 결과', () => {
        const problems = findings.flatMap((f) => {
          const item = ctx.items.find((i) => i.id === f.item);
          if (item === undefined) {
            return [`덩이 id 「${f.item}」이(가) 없습니다. 있는 id: ${ctx.items.map((i) => i.id).join(', ')}`];
          }
          return hasQuote(item, f.quote) ? [] : [`${f.item} 에 「${f.quote}」라는 글이 없습니다. 있는 그대로 옮기세요.`];
        });
        if (problems.length > 0) {
          throw new ToolInputError(`저장하지 않았습니다. 고칠 것:\n- ${problems.join('\n- ')}`);
        }
        ctx.checks.save(ctx.checkId, summary, findings);
        return findings.length === 0 ? '지적 없이 저장했습니다.' : `지적 ${findings.length}개를 저장했습니다.`;
      }),
  );
  return createSdkMcpServer({ name: CHECK_SERVER, version: '1.0.0', tools: [save] });
}
