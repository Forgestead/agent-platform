import { z } from 'zod';

import {
  CLAUDE_FINDING_SOURCES,
  CORRECTED_STANCES,
  COVERAGES,
  PROPOSAL_ROUTES,
  RELATIONS,
  STAGES,
  STANCES,
  STANDINGS,
  VERDICTS,
} from '../api/research.ts';

/**
 * 맞춤 도구의 입력 모양(zod, 「새 연구 시작하기」의 둘은 `setup/shapes.ts`). 잘못된 입력은 SDK 가 이유와 함께 오류 결과로 돌려주어 Claude 가 고쳐 다시 부른다.
 * 설명은 Claude 가 읽는다 — 무엇을 어떤 꼴로 넣는지 짧게 적는다.
 */
const line = (what: string, max = 300) => z.string().trim().min(1, `${what}을(를) 비우지 마세요.`).max(max).describe(what);
const text = (what: string, max = 4000) => z.string().trim().min(1, `${what}을(를) 비우지 마세요.`).max(max).describe(what);
const lines = (what: string, maxItems = 20) => z.array(z.string().trim().min(1).max(500)).max(maxItems).describe(what);
const id = (what: string) => z.number().int().positive().describe(what);
const relevance = z.number().int().min(1).max(5).describe('관련도 1(낮음)~5(높음)');
const year = z.number().int().min(1800).max(2100).optional().describe('출판 연도');

export const saveAnalysisShape = {
  referenceId: id('참고 문헌 id(프롬프트의 참고 문헌 목록에 있는 id)'),
  title: line('논문 제목'),
  authors: lines('저자 이름 목록', 100),
  year,
  venue: z.string().trim().max(300).optional().describe('출처(학회, 저널, arXiv 등)'),
  problem: text('다루는 문제(1~3문장)'),
  method: text('방법(1~3문장)'),
  data: text('쓴 데이터(1~2문장)'),
  results: text('주요 결과(1~3문장)'),
  metrics: z
    .array(z.object({ name: line('지표 이름', 100), value: line('값(단위 포함 가능)', 100) }))
    .max(30)
    .describe('결과의 지표 이름과 값 목록. 논문에 수치가 없으면 빈 목록'),
  limitations: text('한계(1~2문장)'),
  keywords: lines('키워드 3~8개', 15),
  bibtex: text('BibTeX 항목 하나(@article{키, ...}). 키는 서버가 맞춘다', 6000),
};

const quote = z.string().trim().min(8).max(1200).describe('근거가 되는 원문 문장. PDF 에서 그대로 옮기고 번역하거나 줄이지 않는다');
const page = z.number().int().min(1).max(5000).describe('그 문장이 있는 PDF 파일의 쪽(첫 쪽이 1)');
const claimName = line('내 연구의 주장. 기준 문서가 있으면 그 ID(예: H1), 없으면 주장의 짧은 이름', 80);

export const saveComparisonShape = {
  referenceId: id('비교한 참고 문헌 id'),
  relation: z
    .enum(RELATIONS)
    .describe(
      '내 연구와의 관계: SAME_PROBLEM 같은 문제, SAME_METHOD 같은 방법, FOUNDATION 기반 연구, COMPETING 경쟁 연구, BACKGROUND 배경',
    ),
  similarities: lines('같은 점(짧은 구절 목록)', 10),
  differences: lines('다른 점(짧은 구절 목록)', 10),
  opportunities: lines('이 논문에서 보이는 공백이나 기회', 10),
  relevance,
  overlap: z
    .number()
    .int()
    .min(1)
    .max(5)
    .describe(
      '내 연구의 주장과 겹치는 정도. 5 핵심 주장을 이미 보였다, 4 핵심 주장의 일부가 겹친다, 3 문제나 방법 하나가 같다, 2 배경만 같다, 1 거의 겹치지 않는다',
    ),
  theme: line('주제 묶음의 짧은 이름(예: 지연 예측). 같은 묶음은 글자까지 같게 쓴다', 40),
  gist: line('내 연구와의 관계 한 문장: 무엇이 같고 무엇이 달라 겹치거나 겹치지 않는가', 300),
  evidence: z
    .array(
      z.object({
        stance: z.enum(STANCES).describe('SUPPORTS 주장을 뒷받침, CONTRADICTS 주장과 어긋남, OVERLAPS 같은 것을 이미 보임'),
        claim: claimName,
        point: text('원문이 보인 만큼만 적은 해석 한두 문장', 500),
        quote: quote.optional(),
        page: page.optional(),
      }),
    )
    .max(12)
    .describe('내 주장마다 이 논문이 갖는 뜻. quote 와 page 는 PDF 가 있으면 꼭 적고, 초록만 봤으면 뺀다. 없으면 빈 목록'),
  coverage: z
    .array(z.object({ axis: line('비교 기준 이름(정해 둔 이름 그대로)', 40), level: z.enum(COVERAGES) }))
    .max(8)
    .describe('비교 기준마다 이 논문이 다루는 정도: FULL 다룸, PARTIAL 일부, NONE 다루지 않음. 정해 둔 기준을 빠짐없이'),
  keep: z
    .array(line('판단의 번호(E1)', 10))
    .max(100)
    .optional()
    .describe('앞 비교에서 원문으로 확인한 판단 가운데 지금도 내 주장에 맞아 남길 것'),
  drop: z
    .array(z.object({ id: line('판단의 번호(E1)', 10), reason: text('빼는 이유', 300) }))
    .max(100)
    .optional()
    .describe('앞 비교에서 원문으로 확인한 판단 가운데 뺄 것. 내 주장의 문장이 바뀌어 맞지 않거나, evidence 에 고쳐 다시 적은 것'),
};

export const saveVerificationShape = {
  overlap: z
    .object({
      overlap: z.number().int().min(1).max(5).describe('원문을 읽고 직접 매긴 겹침 정도. save_comparison 과 같은 눈금'),
      note: text('그렇게 매긴 이유 한두 문장', 500),
    })
    .optional()
    .describe('겹침 정도를 검증하라고 했을 때만'),
  items: z
    .array(
      z.object({
        id: line('검증할 판단의 번호(E1)', 10),
        verdict: z
          .enum(['CONFIRMED', 'DIFFERS'])
          .describe('CONFIRMED 원문이 그 해석을 그대로 보인다, DIFFERS 원문보다 넓거나 다르게 읽었다'),
        quote,
        page,
        correction: z.string().trim().min(1).max(800).optional().describe('DIFFERS 일 때 원문대로 고친 해석'),
        stance: z
          .enum(CORRECTED_STANCES)
          .optional()
          .describe(
            'DIFFERS 일 때 필수. 고친 해석이 내 주장에 갖는 뜻: SUPPORTS 좁혀도 뒷받침한다, CONTRADICTS 오히려 어긋난다, OVERLAPS 이미 보였다, NONE 근거가 되지 않는다',
          ),
        claim: claimName.optional().describe('주장이 비어 있던 판단이면 이어지는 내 주장. 이어지는 것이 없으면 뺀다'),
      }),
    )
    .max(12)
    .describe('받은 판단을 번호마다 하나씩 모두'),
};

export const saveClaimCheckShape = {
  items: z
    .array(
      z.object({
        claim: claimName,
        name: line('코드(H1) 없이 부르는 쉬운 이름. 전문 용어를 풀고 12자 안팎으로(예: 증설의 한계)', 20),
        meaning: line('그 주장의 뜻 한 줄. 이 분야를 모르는 사람도 읽을 말로(예: 서버를 늘려도 풀리지 않는 병목이 있다)', 50),
        standing: z
          .enum(STANDINGS)
          .describe(
            'BACKED 이 주장 자체를 재거나 증명한 확인된 뒷받침이 있다(일반 이론, 배경, 전제로 적은 문장뿐이면 OPEN), CONTESTED 확인된 어긋남이 있다, OVERLAPPED 확인된 겹침이 있어 차별점이 약하다, OPEN 판단할 근거가 모자라다',
          ),
        summary: text('그렇게 본 이유. 논문 제목과 확인 상태를 함께', 800),
        referenceIds: z.array(id('참고 문헌 id')).max(15).describe('판단에 쓴 논문'),
        proposal: z
          .object({
            title: line('다음에 할 일 한 줄. 어느 논문 때문인지 드러나게', 160),
            brief: text('맡겼을 때 바로 시작할 수 있는 내용: 무엇을, 왜, 무엇이 나오면 끝인지', 2000),
            route: z
              .enum(PROPOSAL_ROUTES)
              .describe('EXPERIMENT 작은 실험 하나로 확인할 일, TEAM 다른 에이전트가 할 일(문서, 문헌, 분석, 주장이나 범위를 고치는 제안)'),
          })
          .optional()
          .describe('할 일이 없으면 뺀다. 억지로 만들지 않는다'),
      }),
    )
    .min(1)
    .max(20),
  asks: z
    .array(
      z.object({
        stage: z
          .enum(STAGES)
          .describe('무엇을 정하는 자리인가: 주장과 가설 HYPOTHESIS, 판정 기준과 계획 DESIGN, 결과 처리 ANALYSIS, 원고 WRITING'),
        claims: z.array(claimName).max(5).describe('이 결정이 걸린 주장. 없으면 빈 목록'),
        question: line('예, 아니요나 고르기로 답할 질문 한 줄. 주장의 코드를 쓰지 않는다', 60),
        finding: line('왜 묻게 됐는지, 지금 알게 된 것 한 줄', 90),
        recommend: z.number().int().min(0).max(2).optional().describe('권하는 선택지의 번호(0부터). 근거가 모자라면 뺀다'),
        why: line('권하는 이유 한 줄. 권하지 않으면 무엇을 따져 봐야 하는지', 90),
        facts: z
          .array(
            z.object({
              label: line('무엇을 잰 값인가', 24),
              value: line('값(예: -53.5%, 14편 중 1편)', 20),
              bar: z.number().min(-1000).max(1000).optional().describe('같은 단위(%)로 크기를 견줄 때만. 막대로 그린다'),
              note: line('읽는 법 한 줄', 60).optional(),
            }),
          )
          .min(1)
          .max(3)
          .describe('판단에 꼭 필요한 근거. 기록에 있는 값만 옮긴다'),
        options: z
          .array(
            z.object({
              label: line('선택지(예: 유지하기)', 14),
              effect: line('고르면 달라지는 것. 부담도 적는다', 100),
              work: text('고르면 에이전트가 할 일. 무엇을, 어디에, 무엇이 나오면 끝인지. 할 것이 없으면 뺀다', 2000).optional(),
            }),
          )
          .min(2)
          .max(3),
        detail: text('더 알고 싶을 때 볼 설명. 주장 원문, 측정 기록, 논문', 2000),
      }),
    )
    .max(5)
    .optional()
    .describe('연구자가 골라야 하는 것만. 급한 것부터'),
};

export const setAxesShape = {
  axes: z
    .array(z.object({ name: line('기준 이름(12자 안팎)', 40), description: line('무엇을 다루면 「다룸」으로 보는가', 200) }))
    .min(3)
    .max(6)
    .describe('내 연구를 이루는 핵심 요소 3~6개(문제 설정, 방법, 제약, 평가 가운데 내 연구를 특징짓는 것)'),
};

export const savePositioningShape = {
  differentiators: lines('내 연구의 차별점(한 줄씩)', 10).min(1),
  gaps: lines('문헌에 남은 공백(한 줄씩)', 10),
};

export const addCandidateShape = {
  title: line('논문 제목'),
  authors: lines('저자 이름 목록', 100),
  year,
  venue: z.string().trim().max(300).optional().describe('출처'),
  url: z.url({ protocol: /^https?$/ }).describe('논문 페이지 주소(http, https)'),
  pdfUrl: z
    .url({ protocol: /^https?$/ })
    .optional()
    .describe('PDF 를 바로 받을 수 있는 주소. 모르면 빼기'),
  summary: text('초록 요약(1~2문장)', 1000),
  reason: text('추천 이유: 내 연구와 어떻게 닿는가(1문장)', 500),
  relevance,
};

export const proposeExperimentShape = {
  title: line('실험 제목(짧게)', 120),
  hypothesis: text('가설(1~2문장)', 1000),
  steps: lines('방법 단계', 20).min(1),
  commands: lines('돌릴 명령(셸 한 줄씩)', 20),
  metrics: lines('볼 지표 이름', 20),
  estimatedMinutes: z
    .number()
    .positive()
    .max(24 * 60)
    .describe('예상 시간(분)'),
  papers: z
    .array(z.object({ referenceId: id('참고 문헌 id'), reason: line('이 계획에서 무엇을 참고했나', 300) }))
    .max(10)
    .optional()
    .describe('설계에 참고한 서재의 논문. 없으면 뺀다'),
  claims: lines('이 실험이 받치는 하위 주장의 ID(예: H1). 기준 문서가 없거나 잇는 주장이 없으면 뺀다', 10).optional(),
};

export const saveExperimentCheckShape = {
  metrics: z
    .array(
      z.object({
        name: line('요청받은 지표 이름 그대로', 100),
        value: z.number().nullable().describe('결과 파일에서 다시 계산한 값. 계산할 수 없으면 null'),
        how: text('어느 파일에서 어떻게 계산했는가. null 이면 그 이유', 1000),
      }),
    )
    .max(50),
  verdict: z.enum(VERDICTS).describe('다시 계산한 값으로 본 가설 판정'),
  note: z.string().trim().max(2000).describe('방법의 문제나 결과를 믿기 어려운 까닭. 없으면 빈 글'),
  blocked: z.string().trim().max(1000).describe('하나도 계산하지 못했으면 그 이유. 계산했으면 빈 글'),
};

export const recordResultShape = {
  experimentId: id('실험 id'),
  status: z.enum(['SUCCESS', 'FAILURE']).describe('실행 성공 또는 실패(명령이 끝까지 돌아 지표를 냈나). 가설 판정과 따로 적는다'),
  verdict: z
    .enum(VERDICTS)
    .describe('가설 판정: SUPPORTED 결과가 가설을 지지, REFUTED 결과가 가설을 반박, INCONCLUSIVE 불확실(실행 실패나 차이가 작음 포함)'),
  metrics: z
    .array(
      z.object({
        name: line('지표 이름', 100),
        value: z.number().describe('숫자 값'),
        unit: z.string().trim().max(30).optional().describe('단위'),
      }),
    )
    .max(50)
    .describe('잰 지표(숫자)'),
  artifacts: z
    .array(z.string().trim().min(1).max(500))
    .max(100)
    .describe('만든 파일: 실험 폴더 기준 상대 경로(예: result.csv, fig/loss.png)'),
  conclusion: text('결론(1~3문장)', 2000),
  reproduction: z
    .object({
      commands: lines('결과를 처음부터 다시 내는 명령(실험 폴더에서 차례로, 셸 한 줄씩)', 30),
      environment: lines('언어와 주요 패키지의 판(예: python 3.11.6, numpy 1.26.4). 셸로 확인한 값', 30),
      seed: z.string().trim().max(100).optional().describe('난수 시드. 없으면 빼기'),
    })
    .describe('재현 정보. 커밋과 OS 는 서버가 적는다'),
};

export const recordFindingShape = {
  text: line('발견 한 줄'),
  sourceKind: z.enum(CLAUDE_FINDING_SOURCES).describe('출처 종류: PAPER 논문, EXPERIMENT 실험, CHAT 대화'),
  sourceId: z.string().trim().max(40).optional().describe('출처 id(논문이면 참고 문헌 id, 실험이면 실험 id). 모르면 빼기'),
};

export const addTodoShape = {
  text: line('할 일 한 줄', 200),
};

export const setStageShape = {
  stage: z
    .enum(STAGES)
    .describe(
      '연구 단계: TOPIC 주제, LITERATURE 문헌 조사, HYPOTHESIS 가설, DESIGN 설계, EXPERIMENT 실험, ANALYSIS 분석, WRITING 작성, SUBMISSION 투고, REVIEW 심사 대응',
    ),
};

export const startWorkShape = {
  title: line('할 일의 짧은 제목', 120),
  brief: text('무엇을 해서 무엇이 나오면 끝인지. 이 대화를 보지 않은 에이전트가 알아듣게', 4000),
  reason: line('여기서 바로 하지 않고 넘기는 이유 한 문장'),
};
