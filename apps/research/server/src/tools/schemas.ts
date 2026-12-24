import { z } from 'zod';

import { CLAUDE_FINDING_SOURCES, COVERAGES, RELATIONS, STAGES, VERDICTS } from '../api/research.ts';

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
  supports: lines('내 연구의 전제나 주장을 뒷받침하는 점(어느 주장을 무엇으로 뒷받침하는지). 없으면 빈 목록', 10),
  coverage: z
    .array(z.object({ axis: line('비교 기준 이름(정해 둔 이름 그대로)', 40), level: z.enum(COVERAGES) }))
    .max(8)
    .describe('비교 기준마다 이 논문이 다루는 정도: FULL 다룸, PARTIAL 일부, NONE 다루지 않음. 정해 둔 기준을 빠짐없이'),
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
    .describe('연구 단계: TOPIC 주제, LITERATURE 문헌 조사, HYPOTHESIS 가설, DESIGN 설계, EXPERIMENT 실험, ANALYSIS 분석, WRITING 작성'),
};

export const suggestHandoffShape = {
  title: line('맡길 일의 짧은 제목', 120),
  brief: text('맡길 내용: 무엇을 해서 무엇이 나오면 끝인지(사람이 고칠 수 있다)', 4000),
  reason: line('연구팀에 맡기는 것이 나은 이유 한 문장'),
};
