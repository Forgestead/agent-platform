import { z } from 'zod';

import { CLAIM_MAX, CLAIM_MIN, DIRECTIONS, EVIDENCE_KINDS, SCOPE_CLASSES, SUPPORTS } from '../api/setup.ts';

/** 「새 연구 시작하기」 도구 둘의 입력 모양. 개수 상한은 문서를 한두 쪽으로 묶어 두려는 것이다. */
const line = (what: string, max = 300) => z.string().trim().min(1, `${what}을(를) 비우지 마세요.`).max(max).describe(what);
const optional = (what: string, max = 300) => z.string().trim().max(max).describe(what);
const lines = (what: string, max: number) => z.array(z.string().trim().min(1).max(400)).max(max).describe(what);
const no = z.number().int().min(1).max(5);
const nos = z.array(no).max(5).describe('잇는 하위 주장 번호(subclaims 의 차례, 1부터)');
const terms = z
  .array(z.object({ term: line('용어', 80), meaning: line('쉬운 설명 한 문장', 300) }))
  .max(12)
  .describe('논문을 처음 쓰는 사람이 모를 만한 용어와 쉬운 설명');

export const proposeClaimsShape = {
  summary: line('지금까지 한 것과 주장하려던 것(2~4문장). 없으면 주제에서 출발했다고 적는다', 1500),
  candidates: z
    .array(
      z.object({
        claim: z.string().trim().min(CLAIM_MIN).max(CLAIM_MAX).describe('주장 한 문장'),
        basis: line('이 주장을 낼 수 있는 까닭(1~3문장)', 1000),
        support: z.enum(SUPPORTS).describe('지금 증거가 받치는 정도: STRONG 충분, PARTIAL 일부, NONE 없음'),
        evidence: z
          .array(
            z.object({
              text: line('증거 한 줄(수치 포함)', 400),
              kind: z.enum(EVIDENCE_KINDS).describe('MEASURED 결과 파일에 있는 잰 값, DESIGN 가정한 값, NONE 아직 하지 않음'),
              source: optional('파일 경로나 논문 주소. MEASURED 는 꼭 폴더 안 파일 경로'),
            }),
          )
          .max(8),
        missing: lines('이 주장을 세우려면 더 해야 하는 실험', 6),
        risk: line('이 주장을 고르면 감수할 것(1~2문장)', 600),
      }),
    )
    .min(2)
    .max(3)
    .describe('주장 후보 2~3개. 잰 결과가 있으면 가장 단단한 결과에서 출발한 후보를 꼭 넣는다'),
  recommended: z.number().int().min(0).max(2).describe('추천하는 후보의 자리(0부터)'),
  reason: line('추천하는 이유(1~2문장)', 600),
  questions: lines('답에 따라 후보가 달라지는 질문. 없으면 빈 목록', 3),
  terms,
};

export const saveDirectionShape = {
  question: line('연구 질문 한 줄'),
  method: line('방법(1~3문장)', 1000),
  contribution: line('기여(1~3문장)', 1000),
  notClaims: lines('이 논문이 주장하지 않는 것', 5).min(1),
  subclaims: z
    .array(z.object({ title: line('짧은 제목', 120), statement: line('하위 주장 한 문장', 400) }))
    .min(1)
    .max(5)
    .describe('핵심 주장을 이루는 하위 주장. 모두 참이면 핵심 주장이 선다'),
  evidence: z
    .array(
      z.object({
        title: line('증거의 짧은 제목', 160),
        claims: nos.min(1),
        kind: z.enum(['실측', '설계값']),
        direction: z.enum(DIRECTIONS).describe('하위 주장을 지지하는가'),
        value: line('수치나 관찰', 600),
        files: z.array(z.string().trim().min(1).max(300)).max(6).describe('근거 파일(폴더 기준 상대 경로). 실측은 하나 이상'),
      }),
    )
    .max(12)
    .describe('이미 있는 증거만. 하지 않은 실험은 scope 에 적는다'),
  scope: z
    .array(
      z.object({
        title: line('할 일이나 갈래', 160),
        class: z.enum(SCOPE_CLASSES).describe('본류: 주장을 직접 받친다. 최소 처리: 피할 수 없지만 주제는 아니다. 후속: 기록만 한다'),
        claims: nos,
        reason: line('그렇게 나눈 이유', 300),
      }),
    )
    .min(1)
    .max(15),
  criteria: z
    .array(
      z.object({
        title: line('무엇을 판정하나', 160),
        claim: no.describe('판정하는 하위 주장 번호'),
        compare: line('무엇과 무엇을 비교하나'),
        metric: line('재는 지표'),
        repeats: line('반복 수와 보고 방식'),
        threshold: line('무엇이면 지지, 무엇이면 지지하지 않음(수치로)', 500),
      }),
    )
    .min(1)
    .max(10)
    .describe('하위 주장마다 하나 이상'),
  outline: z
    .array(z.object({ section: line('절 이름', 80), role: line('그 절이 주장의 어느 부분을 맡나', 300) }))
    .min(1)
    .max(9)
    .describe('논문 골격. 맡는 부분이 없는 절은 넣지 않는다'),
  resultPaths: z.array(z.string().trim().min(1).max(200)).max(8).describe('실험 결과가 놓이는 자리(폴더는 / 로 끝낸다)'),
  paperPaths: z.array(z.string().trim().min(1).max(200)).max(5).describe('원고가 놓이는 자리(폴더는 / 로 끝낸다)'),
  terms,
};

/** 반대 검토(`file_objections`). */
export const objectionsShape = {
  notes: z
    .array(
      z.object({
        no: z.number().int().min(1).max(5).describe('후보나 하위 주장의 번호'),
        weakness: line('가장 약한 점 하나. 무엇이 나오면 이 주장이 무너지는가', 600),
        check: line('정하기 전에 확인할 것 하나', 300),
      }),
    )
    .min(1)
    .max(5),
};
export type ObjectionsInput = z.infer<z.ZodObject<typeof objectionsShape>>;
