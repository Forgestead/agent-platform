import { z } from 'zod';

import { RULE_TOPICS, VENUE_KINDS } from '../api/submission.ts';

/** 투고 준비 도구가 받는 모양. */
const text = (max: number) => z.string().trim().min(1).max(max);
const blank = (max: number) => z.string().trim().max(max);
const limit = z.number().int().positive().max(100_000).nullable();

const venue = {
  kind: z.enum(VENUE_KINDS).nullable().describe('학회면 conference, 학술지면 journal. 알 수 없으면 null'),
  deadline: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .describe('논문 제출 마감일. 예: 2027-03-01. 상시 투고이거나 공고에 없으면 null. 짐작하지 않는다'),
  deadlineNote: blank(200).describe('마감 시각과 시간대, 초록 마감처럼 따로 있는 마감. 없으면 빈 글'),
  limits: z.object({
    maxPages: limit.describe('투고할 때의 최대 쪽수'),
    maxWords: limit.describe('본문의 최대 단어 수'),
    abstractWords: limit.describe('초록의 최대 단어 수'),
    abstractChars: limit.describe('초록의 최대 글자 수'),
    anonymous: z.boolean().nullable().describe('심사 때 저자를 가려야 하면 true. 공고에 없으면 null'),
  }),
  rules: z
    .array(
      z.object({
        topic: z.enum(RULE_TOPICS),
        text: text(400).describe('무엇을 지켜야 하는가. 한 규정에 한 줄'),
        quote: text(800).describe('원문에서 그대로 옮긴 문장'),
        url: blank(500).describe('그 문장이 있는 주소. 붙여 넣은 공고에서 읽었으면 빈 글'),
      }),
    )
    .max(40),
  missing: z.array(text(200)).max(10).describe('찾아보았지만 확인하지 못한 것. 예: AI 활용 규정'),
  changes: z.array(text(300)).max(15).describe('앞서 읽은 규정과 견줘 달라진 것. 처음 읽으면 빈 목록'),
};
export const fileVenueShape = venue;
export type VenueInput = z.infer<z.ZodObject<typeof venue>>;

const form = {
  rules: z
    .array(
      z.object({
        n: z.number().int().positive().describe('받은 규정의 번호'),
        verdict: z.enum(['ok', 'bad', 'unknown']).describe('투고본의 파일만으로 정하지 못하면 unknown'),
        note: text(500).describe('무엇을 보고 그렇게 판단했는가. bad 면 어디를 어떻게 고치면 되는지'),
      }),
    )
    .max(40),
  figures: z
    .array(z.object({ path: text(300), problem: text(500).describe('축 이름이 없거나, 글자가 작거나, 색만으로 구분하는 것') }))
    .max(20)
    .describe('읽기 어려운 그림만'),
};
export const fileFormShape = form;
export type FormInput = z.infer<z.ZodObject<typeof form>>;
