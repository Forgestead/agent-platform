import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { type ReviewFinding, SEEN_KINDS } from '../api/review.ts';
import type { Inspection } from '../render/inspect.ts';
import type { ReviewResult } from '../review/review-service.ts';
import { guard, ToolInputError } from './tool-checks.ts';

/** 영상 검증의 맞춤 도구 하나(앱 안 MCP 서버 `review`). 정지 화면을 준 장면을 빠짐없이 봐야 받는다. */

export const REVIEW_SERVER = 'review';
export const REVIEW_TOOL = `mcp__${REVIEW_SERVER}__save_review`;

export interface ReviewToolContext {
  readonly inspection: Inspection;
  readonly save: (result: ReviewResult) => void;
}

const line = (max: number) => z.string().trim().min(1).max(max);

export function createReviewServer(ctx: ReviewToolContext): McpSdkServerConfigWithInstance {
  const { stills, findings: measured } = ctx.inspection;
  const scenes = [...new Set(stills.map((s) => s.scene))];
  const save = tool(
    'save_review',
    '정지 화면을 보고 찾은 문제를 한 번 기록한다. 문제가 없으면 findings 는 빈 목록이다.',
    {
      summary: line(400).describe('무엇을 봤고 결과가 어떤지 1~2문장'),
      seen: z
        .array(z.object({ scene: line(100), what: line(200).describe('그 장면의 정지 화면에 실제로 보인 것') }))
        .max(100)
        .describe('본 장면 모두'),
      findings: z
        .array(
          z.object({
            scene: line(100).describe('장면 id'),
            beat: z.number().int().min(1).describe('박자 번호(1부터)'),
            kind: z.enum(SEEN_KINDS),
            reason: line(400).describe('화면에서 무엇이 어떻게 보이는지'),
            suggestion: line(400).describe('화면 설계를 어떻게 고치면 풀리는지'),
          }),
        )
        .max(30),
      opinions: z
        .array(z.object({ scene: line(100).nullable(), text: line(300) }))
        .max(5)
        .describe('지루하거나 힘이 빠지는 곳에 대한 의견. 없으면 빈 목록'),
    },
    ({ summary, seen, findings, opinions }) =>
      guard('save_review', '영상 검증 결과', () => {
        const looked = new Set(seen.map((s) => s.scene));
        const missed = scenes.filter((s) => !looked.has(s));
        const problems = missed.length === 0 ? [] : [`보지 않은 장면이 있습니다. 정지 화면을 Read 로 여세요: ${missed.join(', ')}`];
        const out = findings.map((f): ReviewFinding => {
          const still = stills.findLast((s) => s.scene === f.scene && s.beat === f.beat);
          if (still === undefined) {
            problems.push(`장면 「${f.scene}」의 박자 ${f.beat} 은 정지 화면이 없습니다. 본 장면의 id 와 박자 번호를 적으세요.`);
          }
          return { ...f, still: still?.file ?? null };
        });
        if (problems.length > 0) {
          throw new ToolInputError(`저장하지 않았습니다. 고칠 것:\n- ${problems.join('\n- ')}`);
        }
        ctx.save({ summary, findings: [...measured, ...out], opinions });
        return `지적 ${measured.length + out.length}개(프로그램이 잰 것 ${measured.length}개)를 저장했습니다.`;
      }),
  );
  return createSdkMcpServer({ name: REVIEW_SERVER, version: '1.0.0', tools: [save] });
}
