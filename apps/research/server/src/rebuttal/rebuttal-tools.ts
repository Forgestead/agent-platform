import { z } from 'zod';

import { COMMENT_NEEDS } from '../api/review.ts';

/** 심사 대응 도구가 받는 모양. */
const text = (max: number) => z.string().trim().min(1).max(max);
const blank = (max: number) => z.string().trim().max(max);

const comments = {
  comments: z
    .array(
      z.object({
        reviewer: text(60).describe('심사평에 적힌 이름 그대로. 예: 심사자 1, Reviewer #2, 편집위원장'),
        quote: text(4000).describe('심사평에서 그대로 옮긴 글. 한 의견은 한 가지만 묻게 나눈다'),
        ask: text(300).describe('무엇을 해 달라는 말인지 한 줄'),
        major: z.boolean().describe('심사자가 꼭 고치라고 했거나 결론에 영향을 주면 true'),
        need: z.enum(COMMENT_NEEDS).describe('change: 원고, 분석, 실험을 고쳐야 한다. explain: 답변으로 설명하면 된다'),
      }),
    )
    .min(1)
    .max(80),
  skipped: z
    .array(z.object({ quote: text(2000), why: text(200) }))
    .max(40)
    .describe('답할 것이 없는 글(인사, 논문 요약, 칭찬, 안내문)'),
};
export const fileCommentsShape = comments;
export type CommentsInput = z.infer<z.ZodObject<typeof comments>>;

const answer = z.object({
  no: z.number().int().positive().describe('의견 번호'),
  answer: blank(4000).describe('심사자에게 보낼 답변. 답할 수 없으면 빈 글'),
  changes: z.array(z.number().int().positive()).max(30).describe('이 의견 때문에 고친 문장의 번호. 고친 것이 없으면 빈 목록'),
  left: blank(600).describe('아직 하지 않아 답할 수 없는 것. 다 답했으면 빈 글'),
});
export const fileAnswersShape = { answers: z.array(answer).min(1).max(80) };
export type AnswerInput = z.infer<typeof answer>;
