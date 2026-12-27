import { createSdkMcpServer, type McpSdkServerConfigWithInstance, tool } from '@anthropic-ai/claude-agent-sdk';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { Evidence, JobKind } from '../api/research.ts';
import { NotFoundError } from '../errors.ts';
import type { ExperimentService } from '../experiment/experiment-service.ts';
import type { DecisionStore } from '../harness/decisions.ts';
import { FIND_RECORDS_ABOUT, findRecordsShape, type RecordQuery } from '../harness/find-records.ts';
import type { HandoffStore } from '../harness/handoff.ts';
import { recordDecisionShape } from '../harness/harness-tools.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { RecordService, VerifyTarget } from '../record/record-service.ts';
import type { CandidateService } from '../reference/candidate-service.ts';
import { answerPapers, FIND_PAPERS_ABOUT, findPapersShape, lookupPapers, settledLine } from '../reference/paper-lookup.ts';
import type { PaperTextService } from '../reference/paper-text.ts';
import type { ReferenceService } from '../reference/reference-service.ts';
import type { SetupStore } from '../setup/setup-store.ts';
import { proposeClaimsShape, saveDirectionShape } from '../setup/shapes.ts';
import {
  addCandidateShape,
  addTodoShape,
  proposeExperimentShape,
  recordFindingShape,
  recordResultShape,
  saveAnalysisShape,
  saveClaimCheckShape,
  saveComparisonShape,
  saveExperimentCheckShape,
  savePositioningShape,
  saveVerificationShape,
  setAxesShape,
  setStageShape,
  startWorkShape,
} from './schemas.ts';

/** 앱 안 MCP 서버 이름. 도구 이름은 `mcp__research__<도구>`. */
export const RESEARCH_SERVER = 'research';

export const TOOL_NAMES = [
  'save_paper_analysis',
  'save_comparison',
  'save_positioning',
  'set_comparison_axes',
  'add_candidate',
  'propose_experiment',
  'record_experiment_result',
  'record_finding',
  'add_todo',
  'set_stage',
  'propose_claims',
  'save_direction',
  'start_work',
  'find_papers',
  'find_records',
  'record_decision',
  'save_verification',
  'save_claim_check',
  'save_experiment_check',
] as const;
export type ResearchToolName = (typeof TOOL_NAMES)[number];

/** 기록을 남기지 않는 도구. 「이번에 남긴 기록」에 세지 않는다. */
export const READ_TOOLS: readonly ResearchToolName[] = ['find_papers', 'find_records'];
/** 내 연구의 주장을 적는 도구. 기준 문서의 ID 로 확인한다. */
export const CLAIM_TOOLS: readonly ResearchToolName[] = [
  'save_comparison',
  'save_verification',
  'save_claim_check',
  'propose_experiment',
  'record_decision',
];

export function toolId(name: ResearchToolName): string {
  return `mcp__${RESEARCH_SERVER}__${name}`;
}

export interface ToolServices {
  readonly projects: ProjectService;
  readonly references: ReferenceService;
  /** PDF 에서 뽑은 본문. */
  readonly texts: PaperTextService;
  readonly candidates: CandidateService;
  readonly records: RecordService;
  readonly experiments: ExperimentService;
  readonly setup: SetupStore;
  /** 대화가 내는 자동 흐름에 넣는 할 일. */
  readonly handoffs: HandoffStore;
  readonly decisions: DecisionStore;
  /** 지난 결정, 작업, 실험, 발견 찾기. */
  readonly findRecords: (projectId: number, query: RecordQuery) => string;
}

/** 한 실행의 도구 문맥. 서버 인스턴스는 실행마다 새로 만든다(한 인스턴스는 한 연결만 받는다). */
export interface ToolContext {
  readonly projectId: number;
  readonly jobId: number | null;
  readonly kind: JobKind;
  /** `EXP_RUN`: 실행하는 실험. `EXP_PLAN` 재계획: 고칠 실험. `EXP_VERIFY`: 검증할 실험. 그 밖에는 null. */
  readonly experimentId: number | null;
  readonly services: ToolServices;
  /** 이번 실행이 계획을 남긴 실험 id(계획 작업이 끝나면 그 실험들에 세션을 적는다). */
  readonly proposed: number[];
  /** 기준 문서의 주장 ID. 기준 문서가 없으면 빈 목록. */
  readonly claims: readonly string[];
  /** `VERIFY`: 검증할 비교. 기록했으면 `saved` 를 켠다. */
  readonly verify?: VerifyTarget & { saved: boolean };
  /** `COMPARE`: 시작할 때 문헌마다 있던 확인된 판단. 프롬프트에 적은 번호가 도는 동안 바뀌지 않게 붙들어 둔다. */
  readonly settled?: ReadonlyMap<number, readonly Evidence[]>;
}

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };

/** 처리기를 감싼다: 입력이 기록 규칙에 어긋나면 이유를 돌려주어 Claude 가 고쳐 다시 부르게 한다. */
function handle<A>(name: ResearchToolName, work: (args: A) => string | Promise<string>): (args: A) => Promise<Result> {
  return async (args) => {
    try {
      return { content: [{ type: 'text', text: await work(args) }] };
    } catch (e) {
      if (e instanceof InputError || e instanceof NotFoundError) {
        return { content: [{ type: 'text', text: `기록하지 못했습니다: ${e.message}` }], isError: true };
      }
      log.error(`맞춤 도구 ${name} 처리 중 오류: ${(e as Error).stack ?? e}`);
      return { content: [{ type: 'text', text: `서버 오류로 기록하지 못했습니다: ${(e as Error).message}` }], isError: true };
    }
  };
}

/** 기준 문서가 있으면 주장은 그 ID 로만 잇는다. 아니면 주장별로 모을 수 없다. */
function checkClaims(known: readonly string[], given: readonly (string | null | undefined)[]): void {
  const unknown = known.length === 0 ? [] : given.filter((c) => typeof c === 'string' && !known.includes(c));
  if (unknown.length > 0) {
    throw new InputError(`기준 문서에 없는 주장입니다: ${unknown.join(', ')}. 있는 것: ${known.join(', ')}`);
  }
}

/** 앞에서 원문으로 확인한 판단을 말없이 버리지 못하게, 남길지 뺄지 하나씩 정하게 한다. */
function keptEvidence(
  settled: readonly Evidence[],
  keep: readonly string[],
  drop: readonly { readonly id: string; readonly reason: string }[],
): readonly Evidence[] {
  const decided = [...keep, ...drop.map((d) => d.id)];
  const ids = settled.map((e) => e.id);
  const wrong = decided.filter((id, i) => !ids.includes(id) || decided.indexOf(id) !== i);
  if (wrong.length > 0) {
    throw new InputError(
      `keep과 drop에는 앞 비교에서 확인한 판단의 번호를 한 번씩만 적으세요: ${wrong.join(', ')}. 있는 것: ${ids.join(', ') || '없음'}`,
    );
  }
  const left = settled.filter((e) => !decided.includes(e.id));
  if (left.length > 0) {
    throw new InputError(
      `앞 비교에서 원문으로 확인한 판단이 있습니다. 하나씩 keep이나 drop에 적으세요.\n${left.map(settledLine).join('\n')}`,
    );
  }
  return settled.filter((e) => keep.includes(e.id));
}

/** 그 작업이 쓰는 도구만 담은 앱 안 MCP 서버를 새로 만든다. */
export function createResearchServer(ctx: ToolContext, names: readonly ResearchToolName[]): McpSdkServerConfigWithInstance {
  const { projectId, jobId, services: s } = ctx;
  const all = {
    save_paper_analysis: tool(
      'save_paper_analysis',
      '논문 하나의 분석을 기록한다. 화면의 서재 표와 노트, references.bib 가 이 기록으로 만들어진다.',
      saveAnalysisShape,
      handle('save_paper_analysis', (a) => {
        const ref = s.references.saveAnalysis(projectId, { ...a, year: a.year ?? null, venue: a.venue ?? null }, jobId);
        // 노트, bib 를 못 썼으면 결과에 붙여 작업 활동에도 남긴다(서재 메모에도 있다)
        return `분석을 기록했습니다: 참고 문헌 ${ref.id} (${ref.key})${ref.note === null ? '' : `. 단, ${ref.note}`}`;
      }),
    ),
    save_comparison: tool(
      'save_comparison',
      '참고 문헌 하나를 내 연구(RESEARCH.md)와 비교한 결과를 기록한다. 같은 문헌을 다시 기록하면 덮어쓴다.',
      saveComparisonShape,
      handle('save_comparison', (a) => {
        checkClaims(
          ctx.claims,
          a.evidence.map((e) => e.claim),
        );
        const evidence = a.evidence.map((e) => ({ ...e, quote: e.quote ?? null, page: e.page ?? null }));
        const settled =
          ctx.settled?.get(a.referenceId) ?? (ctx.settled === undefined ? s.records.settled(projectId, a.referenceId, ctx.claims) : []);
        const kept = keptEvidence(settled, a.keep ?? [], a.drop ?? []);
        const row = s.records.saveComparison(projectId, { ...a, evidence, kept }, jobId);
        const quotes = evidence.map((e) => ({ ...e, referenceId: a.referenceId }));
        return `비교를 기록했습니다: 참고 문헌 ${row.referenceId}, 관련도 ${row.relevance}${s.texts.quoteNote(projectId, quotes)}`;
      }),
    ),
    save_positioning: tool(
      'save_positioning',
      '비교를 마친 뒤 내 연구의 차별점과 문헌의 공백을 기록한다(프로젝트에 하나, 덮어쓴다).',
      savePositioningShape,
      handle('save_positioning', (a) => {
        s.records.savePositioning(projectId, a, jobId);
        return `차별점 ${a.differentiators.length}개, 공백 ${a.gaps.length}개를 기록했습니다.`;
      }),
    ),
    set_comparison_axes: tool(
      'set_comparison_axes',
      '비교표의 열이 되는 내 연구의 핵심 요소를 정한다(프로젝트에 한 벌, 덮어쓴다). save_comparison 의 coverage 가 이 이름을 쓴다.',
      setAxesShape,
      handle('set_comparison_axes', (a) => {
        const axes = s.records.saveAxes(projectId, a.axes, jobId);
        return `비교 기준 ${axes.length}개를 정했습니다: ${axes.map((x) => x.name).join(', ')}`;
      }),
    ),
    add_candidate: tool(
      'add_candidate',
      '검색에서 찾은 읽을 만한 논문 후보 하나를 기록한다. 사람이 화면에서 추가하거나 무시한다.',
      addCandidateShape,
      handle('add_candidate', (a) => {
        const { row, merged } = s.candidates.record(
          projectId,
          { ...a, year: a.year ?? null, venue: a.venue ?? null, pdfUrl: a.pdfUrl ?? null },
          jobId,
        );
        return merged ? `이미 있는 후보 ${row.id} 와 합쳤습니다.` : `후보 ${row.id} 를 기록했습니다.`;
      }),
    ),
    propose_experiment: tool(
      'propose_experiment',
      '실험 계획 하나를 기록한다. 서버가 experiments/<번호>-<이름>/plan.md 를 쓰고, 사람이 화면에서 승인하면 실행한다.',
      proposeExperimentShape,
      handle('propose_experiment', (a) => {
        checkClaims(ctx.claims, a.claims ?? []);
        const replan = ctx.kind === 'EXP_PLAN' ? ctx.experimentId : null;
        const papers = (a.papers ?? []).map((p) => ({ ...p, title: s.references.inProject(projectId, p.referenceId).title }));
        const row = s.experiments.propose(projectId, { ...a, papers }, jobId, replan);
        if (!ctx.proposed.includes(row.id)) {
          ctx.proposed.push(row.id);
        }
        return `실험 ${row.id}(번호 ${row.no}) 계획을 기록했습니다. 사람의 승인을 기다립니다.`;
      }),
    ),
    record_experiment_result: tool(
      'record_experiment_result',
      '실험을 마치고 결과를 기록한다: 성공/실패, 잰 지표(숫자), 만든 파일(실험 폴더 기준 상대 경로), 결론.',
      recordResultShape,
      handle('record_experiment_result', (a) => {
        const { row, fileError } = s.experiments.recordResult(projectId, a, jobId, ctx.kind === 'EXP_RUN' ? ctx.experimentId : null);
        // result.md 를 못 썼으면 결과에 붙여 작업 활동에도 남긴다(기록은 남았다)
        return `실험 ${row.no} 결과를 기록했습니다: ${row.status}, 판정 ${row.verdict}${fileError === null ? '' : `. 단, ${fileError}`}`;
      }),
    ),
    save_experiment_check: tool(
      'save_experiment_check',
      '결과 파일에서 다시 계산한 지표와 가설 판정을 남긴다. 한 번만 부른다. 기록된 값과의 비교는 서버가 한다.',
      saveExperimentCheckShape,
      handle('save_experiment_check', (a) => {
        if (ctx.experimentId === null) {
          throw new InputError('검증할 실험이 없습니다.');
        }
        s.experiments.saveCheck(ctx.experimentId, a, jobId);
        return '검증을 기록했습니다.';
      }),
    ),
    record_finding: tool(
      'record_finding',
      '중요한 발견 한 줄을 기록한다(현황의 핵심 발견 카드). 긴 글 대신 이것을 쓴다.',
      recordFindingShape,
      handle('record_finding', (a) => {
        const sourceId = a.sourceId ?? (a.sourceKind === 'CHAT' && jobId !== null ? String(jobId) : null);
        const row = s.records.addFinding(projectId, { text: a.text, sourceKind: a.sourceKind, sourceId }, jobId);
        return `발견 ${row.id} 를 기록했습니다.`;
      }),
    ),
    add_todo: tool(
      'add_todo',
      '연구의 다음 할 일 한 줄을 기록한다(현황의 할 일 목록).',
      addTodoShape,
      handle('add_todo', (a) => `할 일 ${s.records.addTodo(projectId, a.text, 'CLAUDE', jobId).id} 를 기록했습니다.`),
    ),
    set_stage: tool(
      'set_stage',
      '연구가 지금 어느 단계인지 기록한다(현황의 단계 진행 바).',
      setStageShape,
      handle('set_stage', (a) => {
        s.projects.setStage(projectId, a.stage, jobId);
        return `단계를 ${a.stage} 로 기록했습니다.`;
      }),
    ),
    propose_claims: tool(
      'propose_claims',
      '이 연구가 낼 수 있는 주장 후보 2~3개를 증거 상태와 함께 기록한다(다시 부르면 덮어쓴다). 연구자가 화면에서 고른다.',
      proposeClaimsShape,
      handle('propose_claims', (a) => {
        s.setup.saveProposal(projectId, a, jobId);
        return `주장 후보 ${a.candidates.length}개를 기록했습니다. 연구자가 고를 때까지 기다립니다.`;
      }),
    ),
    save_direction: tool(
      'save_direction',
      '연구자가 고른 주장으로 만든 방향 문서의 초안을 기록한다(다시 부르면 덮어쓴다). 연구자가 확인하면 서버가 파일을 만든다.',
      saveDirectionShape,
      handle('save_direction', (a) => {
        s.setup.saveDraft(projectId, a, jobId);
        return `초안을 기록했습니다: 하위 주장 ${a.subclaims.length}개, 판정 기준 ${a.criteria.length}개.`;
      }),
    ),
    start_work: tool(
      'start_work',
      '이 대화에서 나온 할 일을 연구의 자동 흐름에 넣는다(답마다 하나, 다시 부르면 덮어쓴다). 이 답이 끝나면 다른 에이전트가 맡아 하고, 또 다른 에이전트가 독립 검증한 뒤 연구에 반영한다.',
      startWorkShape,
      handle('start_work', (a) => {
        if (jobId === null) {
          throw new InputError('대화에서만 넘길 수 있습니다.');
        }
        s.handoffs.suggest(projectId, a, jobId);
        return '적었습니다. 이 답이 끝나면 시작합니다. 여기서 같은 일을 직접 하지 마세요.';
      }),
    ),
    find_papers: tool(
      'find_papers',
      FIND_PAPERS_ABOUT,
      findPapersShape,
      handle('find_papers', (a) =>
        answerPapers(s.texts, projectId, a, (q) =>
          lookupPapers(
            {
              root: s.projects.get(projectId).root,
              references: s.references.list(projectId),
              comparisons: s.records.comparisons(projectId),
            },
            q,
          ),
        ),
      ),
    ),
    find_records: tool(
      'find_records',
      FIND_RECORDS_ABOUT,
      findRecordsShape,
      handle('find_records', (a) => s.findRecords(projectId, a)),
    ),
    record_decision: tool(
      'record_decision',
      '사람과 이야기해 정한 것을 까닭, 버린 대안과 함께 남긴다. 몇 달 뒤 사람과 다른 에이전트가 읽는다. 핵심 주장, 판정 기준, 범위의 승인을 대신하지 않는다.',
      recordDecisionShape,
      handle('record_decision', (a) => {
        checkClaims(ctx.claims, a.claims);
        const replaces = a.replaces ?? null;
        if (replaces !== null) {
          s.decisions.requireReplaceable(projectId, replaces);
        }
        return `결정 ${s.decisions.add(projectId, { ...a, replaces, source: 'chat', jobId }).id}로 남겼습니다.`;
      }),
    ),
    save_verification: tool(
      'save_verification',
      '원문과 견준 결과를 기록한다(한 번). 처음 판단은 지워지지 않고 이 결과가 옆에 붙는다.',
      saveVerificationShape,
      handle('save_verification', (a) => {
        if (ctx.verify === undefined) {
          throw new InputError('원문 검증 작업에서만 씁니다.');
        }
        checkClaims(
          ctx.claims,
          a.items.map((i) => i.claim),
        );
        s.records.saveVerification(
          projectId,
          ctx.verify,
          {
            overlap: a.overlap ?? null,
            items: a.items.map((i) => ({ ...i, correction: i.correction ?? null, stance: i.stance ?? null, claim: i.claim ?? null })),
          },
          jobId,
        );
        ctx.verify.saved = true;
        const { referenceId } = ctx.verify;
        return `검증을 기록했습니다.${s.texts.quoteNote(
          projectId,
          a.items.map((i) => ({ ...i, referenceId })),
        )}`;
      }),
    ),
    save_claim_check: tool(
      'save_claim_check',
      '주장마다 선행연구가 어떻게 서 있는지와 다음에 할 일의 제안, 연구자가 정할 것을 기록한다(프로젝트에 하나, 덮어쓴다). 제안만 남고 사람이 눌러야 시작된다.',
      saveClaimCheckShape,
      handle('save_claim_check', (a) => {
        checkClaims(ctx.claims, [...a.items.map((i) => i.claim), ...(a.asks ?? []).flatMap((x) => x.claims)]);
        s.records.saveClaimCheck(
          projectId,
          a.items.map((i) => ({ ...i, proposal: i.proposal ?? null })),
          (a.asks ?? []).map((x) => ({
            ...x,
            recommend: x.recommend ?? null,
            facts: x.facts.map((f) => ({ ...f, bar: f.bar ?? null, note: f.note ?? null })),
            options: x.options.map((o) => ({ ...o, work: o.work ?? null })),
          })),
          jobId,
        );
        return `주장 ${a.items.length}개의 점검을 기록했습니다.`;
      }),
    ),
  };
  return createSdkMcpServer({
    name: RESEARCH_SERVER,
    version: '1.0.0',
    // 도구 정의를 미뤄 싣지 않는다(ToolSearch 를 거치지 않고 바로 보이게)
    alwaysLoad: true,
    tools: names.map((n) => all[n]),
  });
}
