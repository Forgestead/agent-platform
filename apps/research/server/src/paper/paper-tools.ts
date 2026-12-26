import { z } from 'zod';

import { RECOMMENDATIONS, SENTENCE_KINDS, SEVERITIES } from '../api/paper.ts';

/** 원고 점검 도구가 받는 모양. */
const text = (max: number) => z.string().trim().min(1).max(max);
const blank = (max: number) => z.string().trim().max(max);

const sentence = z.object({
  n: z.number().int().positive().describe('받은 문장의 번호'),
  kind: z
    .enum(SENTENCE_KINDS)
    .describe(
      'result: 이 연구가 얻은 결과나 해석. cited: 다른 문헌에서 온 사실. design: 이 연구가 정한 방법, 설정, 범위. plain: 글의 구성을 알리는 말처럼 근거가 필요 없는 문장',
    ),
  ok: z.boolean().describe('근거가 있고 문장이 근거보다 세게 말하지 않으면 true'),
  evidence: z.array(text(20)).max(10).describe('받치는 근거 행렬 항목의 ID. result 면 꼭 적는다'),
  sources: z
    .array(
      z.object({
        referenceId: z.number().int().positive().describe('서재의 문헌 번호'),
        quote: text(1000).describe('PDF 에서 옮긴 원문 문장'),
        page: z.number().int().positive().nullable(),
      }),
    )
    .max(10)
    .describe('cited 면 문장을 받치는 원문. 직접 열어 확인한 것만'),
  note: blank(1000).describe('어떻게 맞는지(계산한 수면 식, design 이면 정한 문서의 경로). 문제면 무엇이 다른지'),
  request: blank(1000).describe('문제면 어떻게 고치면 되는지. 문제가 없으면 빈 글'),
});
export type SentenceInput = z.infer<typeof sentence>;
export const checkSentencesShape = { sentences: z.array(sentence).min(1).max(60) };

const omission = z.object({
  what: text(600).describe('원고가 빠뜨린 것'),
  why: text(600).describe('왜 독자가 알아야 하는가'),
  where: text(300).describe('어디에 적으면 되는가'),
});
const earlier = z.object({
  n: z.number().int().positive().describe('지난 점검이 찾은 것의 번호'),
  missing: z.boolean().describe('원고에 아직 없으면 true. 원고가 이제 적었거나, 틀린 지적이거나, 다른 번호와 같은 말이면 false'),
  reason: text(600).describe('원고의 어디를 보고 그렇게 정했는지'),
});
export const fileOmissionsShape = {
  omissions: z.array(omission).max(10).describe('새로 찾은 것만. 지난 점검이 찾은 것은 earlier 에서 답한다'),
  earlier: z.array(earlier).max(60).default([]).describe('지난 점검이 찾은 것마다 하나씩. 받은 것이 없으면 빈 목록'),
};
export type OmissionsInput = z.infer<z.ZodObject<typeof fileOmissionsShape>>;

const review = {
  summary: text(2000).describe('이 논문이 무엇을 주장하고 어떻게 보였는지, 읽고 이해한 대로'),
  strengths: z.array(text(500)).max(6),
  points: z
    .array(
      z.object({
        severity: z.enum(SEVERITIES).describe('critical: 이것 하나로 떨어질 문제. major: 고쳐야 할 문제. minor: 고치면 좋은 문제'),
        where: text(200).describe('절, 그림, 표, 문장'),
        point: text(1500),
        suggestion: text(1000),
      }),
    )
    .max(20),
  questions: z.array(text(500)).max(8).describe('저자에게 물을 것'),
  recommendation: z.enum(RECOMMENDATIONS),
};
export const fileReviewShape = review;
export type ReviewInput = z.infer<z.ZodObject<typeof review>>;
