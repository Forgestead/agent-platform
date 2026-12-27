import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { log } from '@forgestead/agent-core/log.ts';
import { z } from 'zod';

import {
  APPROVAL_KINDS,
  type ApprovalKind,
  type ApprovalOption,
  type AuditConcern,
  type BlindValue,
  type Comparison,
  type GateBrief,
  type RecheckItem,
  type ReportIssue,
  RUN_PURPOSES,
  type RunPurpose,
  SERVER_APPROVAL_KINDS,
  type Submission,
  WORKER_ROLES,
  type WorkerRole,
} from '../api/harness.ts';
import type { Alternative } from '../api/study.ts';
import {
  checkSentencesShape,
  fileOmissionsShape,
  fileReviewShape,
  type OmissionsInput,
  type ReviewInput,
  type SentenceInput,
} from '../paper/paper-tools.ts';
import { type AnswerInput, type CommentsInput, fileAnswersShape, fileCommentsShape } from '../rebuttal/rebuttal-tools.ts';
import { FIND_PAPERS_ABOUT, findPapersShape, type PaperQuery } from '../reference/paper-lookup.ts';
import { type ObjectionsInput, objectionsShape } from '../setup/shapes.ts';
import { fileFormShape, fileVenueShape, type FormInput, type VenueInput } from '../submission/submission-tools.ts';
import { FIND_RECORDS_ABOUT, findRecordsShape, type RecordQuery } from './find-records.ts';

/** 하네스 앱 안 MCP 서버 이름. 도구 이름은 `mcp__harness__<도구>`. */
export const HARNESS_SERVER = 'harness';

export const HARNESS_TOOL_NAMES = [
  'assign_task',
  'check_sentences',
  'file_omissions',
  'file_review',
  'file_venue',
  'file_form',
  'file_objections',
  'file_comments',
  'file_answers',
  'request_approval',
  'note_followup',
  'submit_work',
  'start_run',
  'run_status',
  'record_blind',
  'file_report',
  'file_audit',
  'file_gate',
  'find_papers',
  'find_records',
  'record_decision',
] as const;
export type HarnessToolName = (typeof HARNESS_TOOL_NAMES)[number];

export function harnessToolId(name: HarnessToolName): string {
  return `mcp__${HARNESS_SERVER}__${name}`;
}

/** 도구가 부르는 쪽(하네스 서비스). 입력이 규칙에 어긋나면 `Error` 를 던지고, 그 글이 Claude 에게 돌아간다. */
export interface HarnessToolHost {
  assignTask(input: {
    role: WorkerRole;
    title: string;
    goal: string;
    claims: string[];
    acceptance: string;
    approvalId: number | null;
    reason: string;
    next: string[];
    comments: number[];
  }): string;
  requestApproval(input: {
    kind: ApprovalKind;
    title: string;
    reason: string;
    proposal: string;
    claims: string[];
    options: ApprovalOption[];
    replaces: number | null;
  }): string;
  noteFollowup(input: { title: string; reason: string }): string;
  submitWork(input: Submission): string;
  startRun(input: { profile: string; purpose: RunPurpose; params: Record<string, string> }): Promise<string>;
  runStatus(input: { runId: number }): string;
  recordBlind(input: { values: BlindValue[]; judgement: string; blocked: string }): string;
  fileReport(input: {
    verdict: 'pass' | 'fail';
    summary: string;
    issues: ReportIssue[];
    rechecks: RecheckItem[];
    compared: Comparison[];
  }): string;
  /** 진행 점검의 의견. */
  fileAudit(input: { summary: string; concerns: AuditConcern[] }): string;
  /** 관문의 확인 자료. */
  fileGate(input: GateBrief): string;
  checkSentences(input: { readonly sentences: readonly SentenceInput[] }): string;
  fileOmissions(input: OmissionsInput): string;
  fileReview(input: ReviewInput): string;
  /** 투고처의 규정. */
  fileVenue(input: VenueInput): string;
  /** 투고본이 규정에 맞는지. */
  fileForm(input: FormInput): string;
  fileObjections(input: ObjectionsInput): string;
  fileComments(input: CommentsInput): string;
  fileAnswers(input: { readonly answers: readonly AnswerInput[] }): string;
  findPapers(query: PaperQuery): string | Promise<string>;
  findRecords(query: RecordQuery): string;
  recordDecision(input: DecisionArgs): string;
}

export interface DecisionArgs {
  readonly title: string;
  readonly outcome: string;
  readonly reason: string;
  readonly alternatives: Alternative[];
  readonly claims: string[];
  readonly replaces: number | null;
}

/** 모든 도구를 거절하는 바탕. 역할마다 쓰는 것만 덮는다. */
export function refusingHost(reason: string): HarnessToolHost {
  const refuse = (): never => {
    throw new Error(reason);
  };
  return {
    assignTask: refuse,
    requestApproval: refuse,
    noteFollowup: refuse,
    submitWork: refuse,
    startRun: refuse,
    runStatus: refuse,
    recordBlind: refuse,
    fileReport: refuse,
    fileAudit: refuse,
    fileGate: refuse,
    checkSentences: refuse,
    fileOmissions: refuse,
    fileReview: refuse,
    fileVenue: refuse,
    fileForm: refuse,
    fileObjections: refuse,
    fileComments: refuse,
    fileAnswers: refuse,
    findPapers: refuse,
    findRecords: refuse,
    recordDecision: refuse,
  };
}

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };

function wrap<A>(name: HarnessToolName, work: (args: A) => string | Promise<string>): (args: A) => Promise<Result> {
  return async (args) => {
    try {
      return { content: [{ type: 'text', text: await work(args) }] };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (!(e instanceof Error) || e.constructor !== Error) {
        log.warn(`하네스 도구 ${name}: ${message}`);
      }
      return { content: [{ type: 'text', text: `처리하지 못했습니다: ${message}` }], isError: true };
    }
  };
}

const text = (max: number) => z.string().trim().min(1).max(max);
const ids = z.array(z.string().trim().min(1).max(20)).max(20);

/** 결정 하나의 칸. `record_decision`, `submit_work`, 대화의 기록 도구가 함께 쓴다. */
export const decisionShape = {
  title: text(120).describe('무엇을 정했는가. 예: 비교군'),
  outcome: text(400).describe('고른 것'),
  reason: text(1000).describe('그것을 고른 까닭. 근거 파일이나 논문이 있으면 함께'),
  alternatives: z
    .array(z.object({ text: text(200), why: text(400).describe('버린 까닭') }))
    .max(6)
    .describe('견줘 보고 버린 길. 없으면 빈 목록'),
};

export const recordDecisionShape = {
  ...decisionShape,
  claims: ids.describe('걸린 주장(H)이나 범위(SC). 전체에 걸리면 빈 목록'),
  replaces: z.number().int().positive().optional().describe('이 결정이 뒤집는 앞의 결정 번호'),
};

const issueShape = z.object({
  id: text(20).describe('문제 번호. 예: V1'),
  file: z.string().max(300).describe('파일 경로(작업 폴더 기준)'),
  location: z.string().max(200).describe('줄, 절, 표 등 위치'),
  type: text(60).describe('유형. 예: 수치 불일치, 근거 없음, 판정 기준 위반, 범위 이탈, 구현 오류'),
  observed: text(2000).describe('발견한 현상'),
  rule: z.string().max(300).describe('관련 규칙과 근거. 예: R6, EC-H2, E5'),
  reason: text(1000).describe('고쳐야 하는 이유'),
  owner: text(40).describe('담당 역할'),
  request: text(2000).describe('수정 요청'),
});

/** 그 역할이 쓰는 도구만 담은 서버를 실행마다 새로 만든다. */
export function createHarnessServer(host: HarnessToolHost, names: readonly HarnessToolName[]): McpSdkServerConfigWithInstance {
  const all = {
    assign_task: tool(
      'assign_task',
      '작업 하나를 작업자 역할에게 맡긴다. 작업 하나는 작업 브랜치 하나와 PR 하나가 된다. 결과는 검증을 거쳐 알려 준다.',
      {
        role: z.enum(WORKER_ROLES).describe('맡길 역할'),
        title: text(80).describe('PR 제목이 될 짧은 제목'),
        goal: text(4000).describe('무엇을 왜 하는가. 작업자가 이것만 보고 시작할 수 있게'),
        claims: ids.min(1).describe('잇는 하위 주장(H)이나 범위 항목(SC) ID. R1'),
        acceptance: text(2000).describe('완료 조건. 검증 에이전트가 이것을 기준으로 본다'),
        reason: text(300).describe('여러 할 일 가운데 지금 이것을 고른 이유 한두 문장. 연구자가 현황에서 읽는다'),
        next: z.array(text(120)).max(5).describe('이 일이 끝난 뒤에 할 일의 후보. 연구자가 현황에서 읽는다'),
        approvalId: z.number().int().positive().optional().describe('보호 파일을 고쳐야 하는 작업이면 승인된 요청 번호'),
        comments: z
          .array(z.number().int().positive())
          .max(30)
          .optional()
          .describe('이 작업이 답하는 심사 의견 번호. 원문은 플랫폼이 작업자에게 준다'),
      },
      wrap('assign_task', (a) => host.assignTask({ ...a, approvalId: a.approvalId ?? null, comments: a.comments ?? [] })),
    ),
    request_approval: tool(
      'request_approval',
      '연구자(사람)에게 결정을 요청한다. 핵심 주장, 판정 기준, 규칙, 에이전트 지침, 범위를 바꾸거나, 결과가 주장을 반박해 방향을 정해야 하거나, 비용과 공개처럼 되돌리기 어려운 일에 쓴다. 고를 길이 여럿이면 options 를 준다.',
      {
        kind: z.enum(APPROVAL_KINDS.filter((k) => !SERVER_APPROVAL_KINDS.includes(k)) as [ApprovalKind, ...ApprovalKind[]]),
        title: text(120).describe('연구자가 답할 질문 한 줄. 주장의 코드(H1)가 아니라 뜻으로 부른다'),
        reason: text(2000).describe(
          '첫 문장에 지금 알게 된 것과 정해야 하는 이유를 짧게 적는다. 현황에는 첫 문장만 보인다. 자세한 것은 그 뒤에',
        ),
        proposal: text(8000).describe('바꿀 내용. 지금 문장과 바꿀 문장을 함께 적고, 바뀌면 다시 봐야 할 실험과 원고도 적는다'),
        claims: ids.optional().describe('이 결정이 걸린 하위 주장(H)이나 범위(SC) ID'),
        options: z
          .array(z.object({ label: text(40), effect: text(200).describe('고르면 어떻게 되는가') }))
          .min(2)
          .max(4)
          .optional()
          .describe('고를 길이 여럿일 때의 선택지. 권하는 것을 맨 앞에 둔다'),
        replaces: z.number().int().positive().optional().describe('이 요청이 뒤집는 앞의 결정 번호'),
      },
      wrap('request_approval', (a) =>
        host.requestApproval({ ...a, claims: a.claims ?? [], options: a.options ?? [], replaces: a.replaces ?? null }),
      ),
    ),
    note_followup: tool(
      'note_followup',
      '지금 범위 밖이라 하지 않을 아이디어를 후속 후보로 남긴다(R7).',
      { title: text(120), reason: text(1000) },
      wrap('note_followup', (a) => host.noteFollowup(a)),
    ),
    submit_work: tool(
      'submit_work',
      '맡은 작업을 마치고 낸다. 플랫폼이 바뀐 파일을 커밋하고 검증에 넘긴다. 실험을 기다려야 하면 awaitRuns 에 실행 번호를 적는다.',
      {
        summary: text(4000).describe('무엇을 했고 무엇이 바뀌었는가'),
        claims: ids.describe('잇는 H, SC'),
        evidence: ids.describe('더하거나 고친 근거 행렬 항목(E)'),
        files: z.array(z.string().max(300)).max(100).describe('바꾼 파일'),
        notes: z.string().max(4000).describe('검증자와 Manager 가 알아야 할 것. 승인이 필요한 변경 제안도 여기에'),
        followups: z.array(z.string().max(300)).max(20).describe('후속 후보(R7)'),
        awaitRuns: z.array(z.number().int().positive()).max(10).describe('끝나기를 기다릴 실험 실행 번호'),
        responses: z
          .array(z.object({ id: text(20), answer: text(2000) }))
          .max(50)
          .describe('수정 차례면 요청 번호마다 무엇을 고쳤는가'),
        decisions: z
          .array(z.object(decisionShape))
          .max(5)
          .optional()
          .describe('하면서 정한 방법과 버린 길. 나중에 까닭을 물을 만한 것만. 사소한 구현은 적지 않는다'),
      },
      wrap('submit_work', (a) => host.submitWork({ ...a, decisions: a.decisions ?? [] })),
    ),
    start_run: tool(
      'start_run',
      '실험 실행 프로필(governance/experiments.json) 하나를 이 작업의 코드로 실행한다. 바로 실행 번호를 돌려주고 뒤에서 돈다.',
      {
        profile: text(60),
        purpose: z
          .enum(RUN_PURPOSES)
          .describe('judge: 확정된 판정 기준으로 주장을 판정할 실험. explore: 살펴보는 실험이며 지지나 반박의 근거로 쓰지 못한다'),
        params: z.record(z.string().max(40), z.string().max(200)).describe('프로필 인자. 없으면 기본값'),
      },
      wrap('start_run', (a) => host.startRun(a)),
    ),
    run_status: tool(
      'run_status',
      '실험 실행의 상태, 진행 칸 수, 로그 끝을 본다.',
      { runId: z.number().int().positive() },
      wrap('run_status', (a) => host.runStatus(a)),
    ),
    record_blind: tool(
      'record_blind',
      '제출 내용을 보기 전에 원시 결과에서 직접 계산한 값과 판정을 남긴다. 한 번만 부르고, 남긴 뒤에는 고칠 수 없다.',
      {
        values: z
          .array(
            z.object({
              name: text(120).describe('무엇의 값인가. 비교할 때 이 이름을 그대로 쓴다'),
              value: text(300).describe('값과 단위, 구간'),
              how: text(1000).describe('어느 파일에서 어떻게 계산했는가'),
            }),
          )
          .max(40),
        judgement: z.string().max(2000).describe('판정 기준에 비춘 판정. 기준이 없으면 판정하지 않았다고 적는다'),
        blocked: z.string().max(1000).describe('계산하지 못했으면 그 이유. 계산했으면 빈 글'),
      },
      wrap('record_blind', (a) => host.recordBlind(a)),
    ),
    file_audit: tool(
      'file_audit',
      '진행 점검의 의견을 낸다. 한 번만 부른다. 조정할 것이 없으면 concerns 를 비운다.',
      {
        summary: text(1500).describe('핵심 주장을 향해 가고 있는지, 연구자가 읽을 세 문장 안팎. 전문 용어는 풀어 쓴다'),
        concerns: z
          .array(
            z.object({
              claim: z.string().trim().max(20).describe('걸린 주장 ID. 전체 이야기면 CC'),
              observed: text(600).describe('무엇이 걱정되는가. 받은 숫자나 파일을 근거로'),
              suggestion: text(400).describe('무엇을 바꾸면 되는가'),
            }),
          )
          .max(3),
      },
      wrap('file_audit', (a) => host.fileAudit(a)),
    ),
    file_gate: tool(
      'file_gate',
      '연구자가 정하기 전에 볼 확인 자료를 낸다. 한 번만 부른다.',
      {
        plain: text(800).describe('무엇을 정하는가. 이 분야를 모르는 사람도 읽을 말로 두세 문장'),
        why: text(800).describe('왜 지금 정해야 하고, 정하면 무엇이 달라지는가'),
        weakest: text(600).describe('이 결정에서 가장 약한 점 하나'),
        questions: z.array(text(300)).min(1).max(3).describe('심사자가 물을 만한 질문'),
        figure: z.string().max(300).nullable().describe('가장 중요한 그림 파일의 경로(png, jpg, svg). 없으면 null'),
        sources: z
          .array(z.object({ label: text(60), path: text(300) }))
          .max(5)
          .describe('원본 자료의 파일 경로'),
      },
      wrap('file_gate', (a) => host.fileGate(a)),
    ),
    check_sentences: tool(
      'check_sentences',
      '원고의 문장마다 근거와 맞는지 확인한 것을 낸다. 여러 번 나눠 낼 수 있고, 받지 못한 번호는 까닭과 함께 돌려준다.',
      checkSentencesShape,
      wrap('check_sentences', (a) => host.checkSentences(a)),
    ),
    file_omissions: tool(
      'file_omissions',
      '원고가 빠뜨린 불리한 결과와 시도를 낸다. 없으면 빈 목록으로 한 번 부른다.',
      fileOmissionsShape,
      wrap('file_omissions', (a) => host.fileOmissions(a)),
    ),
    file_review: tool(
      'file_review',
      '심사평을 낸다. 한 번만 부른다.',
      fileReviewShape,
      wrap('file_review', (a) => host.fileReview(a)),
    ),
    file_venue: tool(
      'file_venue',
      '투고처의 규정을 정리해 낸다. 한 번만 부른다. 거절되면 까닭을 보고 고쳐 다시 낸다.',
      fileVenueShape,
      wrap('file_venue', (a) => host.fileVenue(a)),
    ),
    file_form: tool(
      'file_form',
      '투고본이 규정마다 맞는지 본 것을 낸다. 한 번만 부른다.',
      fileFormShape,
      wrap('file_form', (a) => host.fileForm(a)),
    ),
    file_objections: tool(
      'file_objections',
      '주장 후보나 하위 주장마다 가장 약한 점을 낸다. 번호를 빠뜨리지 않는다.',
      objectionsShape,
      wrap('file_objections', (a) => host.fileObjections(a)),
    ),
    file_comments: tool(
      'file_comments',
      '심사평을 의견마다 나눠 낸다. 빠진 글이 있으면 돌려주니, 넣어서 전부 다시 낸다.',
      fileCommentsShape,
      wrap('file_comments', (a) => host.fileComments(a)),
    ),
    file_answers: tool(
      'file_answers',
      '심사 의견마다 답변의 초안을 낸다. 여러 번 나눠 낼 수 있고, 받지 못한 번호는 까닭과 함께 돌려준다.',
      fileAnswersShape,
      wrap('file_answers', (a) => host.fileAnswers(a)),
    ),
    file_report: tool(
      'file_report',
      '검증 보고서를 낸다. 문제가 하나라도 고쳐야 하면 fail. 재검증이면 앞 문제 번호마다 해소 여부를 rechecks 에 적는다.',
      {
        verdict: z.enum(['pass', 'fail']),
        summary: text(4000),
        issues: z.array(issueShape).max(50),
        rechecks: z.array(z.object({ id: text(20), resolved: z.boolean(), note: z.string().max(1000) })).max(50),
        compared: z
          .array(
            z.object({
              name: text(120),
              mine: text(300),
              theirs: text(300).describe('제출한 값. 제출에 없으면 「없음」'),
              match: z.boolean().describe('제출이 이 값을 다루지 않아 어긋나지도 않으면 true'),
              note: z.string().max(1000),
            }),
          )
          .max(40)
          .describe('먼저 계산한 값마다 하나. 먼저 계산한 값이 없으면 빈 목록'),
      },
      wrap('file_report', (a) => host.fileReport(a)),
    ),
    find_papers: tool(
      'find_papers',
      FIND_PAPERS_ABOUT,
      findPapersShape,
      wrap('find_papers', (a) => host.findPapers(a)),
    ),
    find_records: tool(
      'find_records',
      FIND_RECORDS_ABOUT,
      findRecordsShape,
      wrap('find_records', (a) => host.findRecords(a)),
    ),
    record_decision: tool(
      'record_decision',
      '연구를 진행하면서 스스로 정한 것을 까닭, 버린 대안과 함께 남긴다. 몇 달 뒤 다른 에이전트가 읽는다. 연구자의 승인이 필요한 것은 request_approval 로 묻는다.',
      recordDecisionShape,
      wrap('record_decision', (a) => host.recordDecision({ ...a, replaces: a.replaces ?? null })),
    ),
  };
  // 도구 정의를 미뤄 싣지 않는다(ToolSearch 를 거치지 않고 바로 보이게)
  return createSdkMcpServer({ name: HARNESS_SERVER, version: '1.0.0', alwaysLoad: true, tools: names.map((n) => all[n]) });
}
