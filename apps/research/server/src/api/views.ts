/**
 * API 응답 모양(서버와 화면이 함께 쓴다). 시각은 모두 밀리초 정수(UTC). 이 파일은 같은 폴더의
 * `research.ts`, `harness.ts` 와 core `api/jobs.ts` 만 가져온다.
 */
import type { QueueView } from '@forgestead/agent-core/api/jobs.ts';

import type { Check, HarnessJobKind, RunPurpose, SeriesLine } from './harness.ts';
import type { MaintainChange } from './maintain.ts';
import type {
  AddedBy,
  Ask,
  AxisCoverage,
  CandidateState,
  ChatMode,
  CheckState,
  ClaimAssessment,
  ClaimName,
  Closed,
  CompareAxis,
  CompareBasis,
  Evidence,
  ExperimentCheck,
  ExperimentPlan,
  ExperimentStatus,
  FindingSource,
  JobKind,
  LiteratureRunState,
  MetricValue,
  PaperAnalysis,
  PaperPage,
  PlanPaper,
  Positioning,
  ReferenceStatus,
  Relation,
  Reproduction,
  RunInfo,
  Stage,
  Stance,
  TodoOrigin,
  Verdict,
  VerdictBy,
} from './research.ts';

export type JobStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED' | 'ABORTED';
export type EventKind = 'TOOL' | 'TOOL_RESULT' | 'TEXT' | 'ERROR' | 'INFO';

/** 오류 응답(400, 404, 409, 500, core 접근 거부 403). `result` 는 화면에 그대로 보이는 글이다. */
export interface ErrorBody {
  readonly ok: false;
  readonly result: string;
}

export interface SystemView {
  readonly name: string;
  readonly version: string;
  readonly os: string;
  /** 이 PC 에서 실험을 실행하지 못하는 이유(Windows). 되면 null. */
  readonly expRunBlocked: string | null;
  /** 대화의 「실행」을 못 쓰는 이유(Windows, 샌드박스 도구 없음). 쓸 수 있으면 null. */
  readonly chatRunBlocked: string | null;
  readonly model: string | null;
  /** 이 프로세스를 띄운 시각(밀리초). 화면이 「재시작」 뒤 새 프로세스를 알아본다. */
  readonly startedAt: number;
}

/** 폴더 선택 창의 결과. 취소했으면 `path` 가 null. */
export interface PickedFolderView {
  readonly path: string | null;
  /** 고른 폴더를 등록할 수 없는 이유. 등록할 수 있으면 null. */
  readonly problem: string | null;
}

export interface ProjectView {
  readonly id: number;
  readonly name: string;
  readonly root: string;
  readonly stage: Stage;
  readonly question: string | null;
  readonly positioning: Positioning | null;
  readonly missing: boolean;
  /** 닫은 연구면 그 까닭. */
  readonly closed: Closed | null;
  readonly allowedDomains: readonly string[];
  /** 샌드박스 셸이 더 읽을 홈 경로(`~/…`). */
  readonly shellReadPaths: readonly string[];
  readonly createdAt: number;
}

/** 논문 파일(PDF, 노트, 서버가 만든 bib)을 git 에서 제외한 상태. */
export interface ReferenceGitView {
  /** `NONE`: git 저장소가 아니다. `EXCLUDED`: 제외했다. `FAILED`: 제외하지 못했다(`problem`). */
  readonly state: 'NONE' | 'EXCLUDED' | 'FAILED';
  readonly problem: string | null;
  /** git 이 이미 추적해 제외가 듣지 않는 파일(프로젝트 폴더 기준). */
  readonly tracked: readonly string[];
}

export interface FindingView {
  readonly id: number;
  readonly text: string;
  readonly sourceKind: FindingSource;
  readonly sourceId: string | null;
  /** 출처의 이름(논문 제목, 실험 제목, 대화 첫 줄). */
  readonly sourceLabel: string | null;
  readonly jobId: number | null;
  readonly createdAt: number;
}

export interface TodoView {
  readonly id: number;
  readonly text: string;
  readonly done: boolean;
  readonly origin: TodoOrigin;
  readonly createdAt: number;
}

export interface JobView {
  readonly id: number;
  readonly projectId: number | null;
  /** 연구 작업(`JOB_KINDS`)이나 하네스 작업(`H_*`). 라벨은 `jobKindLabel`. */
  readonly kind: JobKind | HarnessJobKind;
  readonly title: string;
  /** 작업 대상(분석하는 참고 문헌, 계획·실행하는 실험). 새 실험 계획은 null. */
  readonly referenceId: number | null;
  readonly experimentId: number | null;
  /** 「선행연구 찾기」가 이어서 돌린 작업. 여러 개가 잇따라 끝나므로 완료를 하나씩 알리지 않는다. */
  readonly quiet: boolean;
  readonly status: JobStatus;
  readonly error: string | null;
  /** 마지막 답 글(끝난 작업). */
  readonly answer: string | null;
  readonly createdAt: number;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  readonly costUsd: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface JobEventView {
  readonly id: number;
  readonly jobId: number;
  readonly at: number;
  readonly kind: EventKind;
  readonly message: string;
  /** 긴 본문(조회 API 만, 실시간 알림에는 없다). */
  readonly detail?: string | null;
}

/** 작업 줄의 상태(core `api/jobs.ts`). */
export type { QueueView };

export interface ActiveJobsView {
  readonly queue: QueueView;
  readonly jobs: readonly JobView[];
}

/** 최근 활동 타임라인 한 줄(작업마다). */
export interface TimelineItem extends JobView {
  /** 남긴 기록 수(도구 이름 -> 수). */
  readonly records: Readonly<Record<string, number>>;
}

export interface MetricSeries {
  /** 실험에서 잰 지표 이름 전부(많이 나온 것부터). */
  readonly names: readonly string[];
  readonly experiments: readonly {
    readonly id: number;
    readonly no: number;
    readonly title: string;
    readonly status: ExperimentStatus;
    readonly metrics: readonly MetricValue[];
  }[];
}

export interface OverviewView {
  readonly project: ProjectView;
  readonly counts: {
    readonly referencesDone: number;
    readonly referencesTotal: number;
    readonly candidatesPending: number;
    readonly experimentsDone: number;
    readonly experimentsFailed: number;
    /** 계획, 승인, 실행 중. */
    readonly experimentsActive: number;
    readonly findings: number;
  };
  /** 「확인할 일」: 사람이 해야 다음으로 넘어가는 것. 현황 맨 위 띠가 있는 것만 보인다. */
  readonly waiting: {
    /** 승인을 기다리는 실험(계획 상태), 번호순. */
    readonly experiments: readonly { readonly id: number; readonly no: number; readonly title: string }[];
    /** PC 나 서버의 상태 때문에 시작하지 못한 실험. */
    readonly runs: readonly { readonly id: number; readonly profile: string; readonly text: string }[];
    /** 추가하거나 무시하기를 기다리는 검색 후보 수. */
    readonly candidates: number;
    /** 분석이 실패한 참고 문헌(다시 분석하거나 지운다). */
    readonly failedReferences: readonly { readonly id: number; readonly title: string }[];
  };
  readonly findings: readonly FindingView[];
  readonly todos: readonly TodoView[];
  readonly metrics: MetricSeries;
  readonly timeline: readonly TimelineItem[];
}

export interface ReferenceView {
  readonly id: number;
  readonly key: string;
  readonly file: string | null;
  readonly title: string;
  readonly authors: readonly string[];
  readonly year: number | null;
  readonly venue: string | null;
  readonly url: string | null;
  readonly analysis: PaperAnalysis | null;
  /** 이 문헌의 BibTeX 항목 하나(인용 키는 `key`). 분석 전이나 링크만이면 아는 칸으로 만든 `@misc`. */
  readonly bibtex: string;
  readonly status: ReferenceStatus;
  readonly addedBy: AddedBy;
  readonly note: string | null;
  /** 내 메모(사람이 적은 것). 없으면 null. */
  readonly memo: string | null;
  readonly createdAt: number;
}

/** PDF 에서 뽑은 본문(서재의 「본문 보기」). */
export interface ReferenceTextView {
  readonly title: string;
  readonly pages: readonly PaperPage[];
  /** 본문이 없는 이유. */
  readonly note: string | null;
  /** 이 문헌에서 기록한 인용문을 적은 쪽의 본문과 자동으로 맞춰 본 결과. */
  readonly quotes: {
    readonly total: number;
    readonly missed: readonly { readonly quote: string; readonly page: number | null; readonly foundOn: readonly number[] }[];
  };
}

export interface ComparisonView {
  readonly id: number;
  readonly referenceId: number;
  readonly referenceKey: string;
  readonly referenceTitle: string;
  readonly referenceYear: number | null;
  readonly authors: readonly string[];
  readonly venue: string | null;
  readonly url: string | null;
  /** 프로젝트 폴더 기준 PDF 경로. 링크만이면 null. */
  readonly file: string | null;
  readonly relation: Relation;
  /** 내 연구의 주장과 겹치는 정도 1~5(검증이 고쳤으면 고친 값). 0.19.0 전에 비교한 기록은 null. */
  readonly overlap: number | null;
  /** 겹침 정도의 원문 검증. `original` 은 처음 매긴 값. 검증할 만큼 겹치지 않으면 null. */
  readonly overlapCheck: { readonly state: CheckState; readonly original: number | null; readonly note: string | null } | null;
  readonly theme: string | null;
  /** 내 연구와의 관계 한 문장. */
  readonly gist: string | null;
  /** 내 주장마다의 뒷받침, 어긋남, 겹침과 그 검증 상태. */
  readonly evidence: readonly (Evidence & { readonly state: CheckState })[];
  /** 내 연구를 뒷받침하는가. 검증에서 해석이 다르다고 나온 것은 세지 않는다. */
  readonly backs: boolean;
  readonly coverage: readonly AxisCoverage[];
  readonly basis: CompareBasis;
  readonly similarities: readonly string[];
  readonly differences: readonly string[];
  readonly opportunities: readonly string[];
  readonly relevance: number;
  readonly createdAt: number;
}

export interface ComparisonsView {
  readonly items: readonly ComparisonView[];
  readonly positioning: Positioning | null;
  /** 비교할 수 있는 참고 문헌 수: 분석을 마쳤거나, PDF 는 없지만 초록 요약이 있는 것. */
  readonly comparable: number;
  /** 그 가운데 아직 비교하지 않았거나 다시 비교해야 하는 수. */
  readonly pending: number;
  /** 원문과 견줄 판단이 남은 문헌 수(원문이 있는 것만). */
  readonly toVerify: number;
  /** 비교표의 열. 비교 전이면 빈 목록. */
  readonly axes: readonly CompareAxis[];
  /** 아직 비교 기록이 없는 참고 문헌. */
  readonly uncompared: readonly {
    readonly id: number;
    readonly title: string;
    readonly year: number | null;
    readonly status: ReferenceStatus;
  }[];
}

/** 「방향 점검」의 주장 하나: 비교 기록에서 센 수와 마지막 점검의 판단. */
export interface ClaimCheckItem {
  readonly claim: string;
  /** 기준 문서의 제목. 기준 문서가 없으면 null. */
  readonly title: string | null;
  /** 쉬운 이름과 한 줄 뜻. 아직 없으면 null. */
  readonly name: ClaimName | null;
  /** 해석이 다르다고 나온 것은 빼고 센 논문 수. `confirmed` 는 그 가운데 원문에서 확인한 것. */
  readonly counts: Readonly<Record<Stance, { readonly total: number; readonly confirmed: number }>>;
  readonly assessment:
    | (Omit<ClaimAssessment, 'claim' | 'name' | 'meaning' | 'referenceIds'> & {
        readonly papers: readonly { readonly id: number; readonly title: string }[];
        /** 점검한 뒤 비교나 검증이 바뀌어, 판단을 받치던 확인된 기록이 하나도 남지 않았는가. */
        readonly unfounded: boolean;
      })
    | null;
}

export interface ClaimCheckView {
  readonly items: readonly ClaimCheckItem[];
  /** 연구자가 정할 것과 정한 것. */
  readonly asks: readonly Ask[];
  /** 지금 비교되어 있는 문헌 수. 0 이면 점검할 수 없다. */
  readonly compared: number;
  readonly checkedAt: number | null;
  /** 점검한 뒤 비교나 검증이 바뀌었는가. */
  readonly stale: boolean;
  /** 자동 흐름을 쓸 수 있는가(기준 문서가 있는 연구). */
  readonly team: boolean;
}

/** 「선행연구 찾기」의 진행. */
export interface LiteratureRunView {
  readonly id: number;
  readonly state: LiteratureRunState;
  /** 찾아서 남긴 논문 수(이미 있던 후보 포함). */
  readonly found: number;
  /** 서재에 넣은 수(이미 서재에 있던 것 포함). */
  readonly added: number;
  /** 실제 논문인지 확인하지 못해 후보로 남겨 둔 수. */
  readonly held: number;
  /** 넣은 것 가운데 분석이 끝난 수와 분석할 수. */
  readonly analyzed: number;
  readonly toAnalyze: number;
  readonly error: string | null;
  readonly startedAt: number;
  readonly finishedAt: number | null;
}

export interface CandidateView {
  readonly id: number;
  readonly title: string;
  readonly authors: readonly string[];
  readonly year: number | null;
  readonly venue: string | null;
  readonly url: string;
  readonly pdfUrl: string | null;
  readonly summary: string;
  readonly reason: string;
  readonly relevance: number;
  readonly state: CandidateState;
  readonly referenceId: number | null;
  readonly createdAt: number;
}

export interface AcceptView {
  readonly reference: ReferenceView;
  readonly linkOnly: boolean;
  /** 링크만 넣은 원인(머리말 없이). */
  readonly reason: string | null;
  /** PDF 는 받아 넣었지만 분석을 접수하지 못한 이유. 서재의 「다시 분석」으로 잇는다. */
  readonly analyzeError: string | null;
}

export interface ExperimentView {
  readonly id: number;
  readonly no: number;
  readonly dir: string;
  readonly title: string;
  readonly hypothesis: string;
  readonly plan: ExperimentPlan;
  /** 계획이 참고한 논문. */
  readonly papers: readonly PlanPaper[];
  readonly status: ExperimentStatus;
  readonly metrics: readonly MetricValue[];
  readonly artifacts: readonly string[];
  readonly conclusion: string | null;
  /** 가설 판정(0.7.0). 기록 전이거나 그 전에 끝난 실험은 null. */
  readonly verdict: Verdict | null;
  readonly verdictBy: VerdictBy | null;
  /** 이 실험이 받치는 주장. */
  readonly claims: readonly string[];
  /** 실행하기 전이거나 0.24.0 전의 실험은 null. */
  readonly purpose: RunPurpose | null;
  readonly criteria: readonly string[];
  /** 끝난 실험의 검증 표시. 결과가 없으면 null. */
  readonly check: Check | null;
  readonly checked: ExperimentCheck | null;
  readonly reproduction: Reproduction | null;
  readonly runInfo: RunInfo | null;
  /** 내 메모(사람이 적은 것). 없으면 null. */
  readonly memo: string | null;
  readonly runJobId: number | null;
  readonly createdAt: number;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
}

export interface CommandView {
  readonly id: string;
  readonly command: string;
  readonly description: string | null;
  readonly startedAt: number;
  readonly durationMs: number | null;
  readonly ok: boolean | null;
  /** 종료 코드(오류 아닌 결과는 0). 아직 결과가 없거나 거부됐으면 null. */
  readonly exitCode: number | null;
  readonly outputTail: string;
  readonly moreLines: number;
}

export interface FileView {
  readonly path: string;
  readonly name: string;
  readonly size: number;
  readonly kind: 'image' | 'csv' | 'text' | 'other';
  readonly modifiedAt: number;
}

export interface ExperimentDetailView {
  readonly experiment: ExperimentView;
  readonly commands: readonly CommandView[];
  readonly files: readonly FileView[];
  readonly runJob: JobView | null;
  /** 이 PC 에서 실행하지 못하는 이유(Windows). */
  readonly runBlocked: string | null;
}

/** 새 논문 자동 검색(프로젝트마다 하나). */
export interface PaperWatchView {
  readonly keywords: readonly string[];
  /** 요일 키(`MON` ~ `SUN`). 비면 매일. */
  readonly days: readonly string[];
  /** `HH:mm`, 서버가 도는 PC 의 시간대. */
  readonly runAt: string;
  readonly enabled: boolean;
  readonly nextRunAt: number | null;
  readonly lastRunAt: number | null;
  readonly lastStatus: JobView['status'] | null;
  /** 지난번에 새로 찾은 후보 수. */
  readonly lastFound: number;
  /** 지난번에 시작하지 못했거나 실패한 이유. */
  readonly lastError: string | null;
}

/** 글 파일 미리보기. 큰 파일은 로그면 끝, 그 밖은 앞만 싣는다. 바이너리면 `text` 가 null. */
export interface TextView {
  readonly text: string | null;
  readonly size: number;
  readonly part: 'all' | 'head' | 'tail';
}

/** csv 의 숫자 열로 그린 꺾은선. 그릴 만한 열이 없으면 `lines` 가 비어 있다. */
export interface CsvChartView {
  /** 가로축으로 쓴 열 이름. null 이면 행 번호. */
  readonly x: string | null;
  readonly lines: readonly SeriesLine[];
  /** 파일이 커서 앞부분만 읽었다. */
  readonly truncated: boolean;
}

export interface CsvView {
  readonly rows: readonly (readonly string[])[];
  readonly truncated: boolean;
}

/** 대화가 돌린 명령 하나. */
export interface ChatCommand {
  readonly command: string;
  /** 결과가 오류였는가. 아직 결과가 없으면(도는 중) null. */
  readonly ok: boolean | null;
  /** 종료 코드(오류 아닌 결과는 0). 아직 결과가 없거나, 거부됐거나, 시간 초과처럼 코드 없이 끝났으면 null. */
  readonly exitCode: number | null;
  /** 돌지 않고 권한 규칙에 거부됐다. 코드 없는 다른 오류(시간 초과, 중단)와 가른다. */
  readonly denied: boolean;
}

/** 대화가 고친 자리 하나(Edit 는 바꾼 앞뒤 조각, Write 는 쓴 내용). */
export interface FileEdit {
  /** 프로젝트 폴더 기준 상대 경로. */
  readonly path: string;
  readonly kind: 'edit' | 'write';
  /** 바꾼 조각들. Write 는 앞이 빈 글인 하나. */
  readonly hunks: readonly { readonly before: string; readonly after: string }[];
  /** 기록할 때 입력이 길어 가운데를 줄였다. */
  readonly truncated: boolean;
}

/** 대화 한 차례의 「바뀐 내용」(펼칠 때 읽는다): 고친 자리와 돌린 명령의 출력 끝. */
export interface ChatChanges {
  readonly edits: readonly FileEdit[];
  readonly commands: readonly CommandView[];
}

export interface ChatTurn {
  readonly jobId: number;
  /** 이 차례의 모드: RUN = 「실행」(`CHAT_RUN`), WEB = 「웹」(`CHAT`). */
  readonly mode: ChatMode;
  readonly message: string;
  readonly status: JobStatus;
  readonly answer: string | null;
  readonly error: string | null;
  readonly createdAt: number;
  readonly finishedAt: number | null;
  readonly records: Readonly<Record<string, number>>;
  /** 이 대화가 고친 파일(프로젝트 폴더 기준 상대 경로, 처음 고친 차례). 거부되거나 실패한 편집은 빠진다. */
  readonly files: readonly string[];
  /** 이 대화가 돌린 명령(「실행」 모드), 돌린 차례대로. */
  readonly commands: readonly ChatCommand[];
  /** 이 답을 낸 세션(바뀌면 화면이 「새 대화」 구분선을 긋는다). */
  readonly sessionId: string | null;
}

export interface ResearchMdView {
  readonly exists: boolean;
  readonly text: string;
}

/** 실시간 알림(`/api/events`, SSE). 이벤트 이름이 `type` 이다. */
export type LiveMessage =
  | { readonly type: 'job'; readonly job: JobView }
  | { readonly type: 'activity'; readonly event: JobEventView }
  | { readonly type: 'queue'; readonly status: QueueView }
  | { readonly type: 'maintain'; readonly change: MaintainChange }
  | {
      readonly type: 'record';
      readonly projectId: number;
      readonly kind:
        | 'project'
        | 'research-md'
        | 'stage'
        | 'positioning'
        | 'reference'
        | 'candidate'
        | 'paper-watch'
        | 'literature-run'
        | 'comparison'
        | 'claim-check'
        | 'experiment'
        | 'finding'
        | 'todo'
        | 'setup'
        | 'h-task'
        | 'h-report'
        | 'h-approval'
        | 'h-run'
        | 'h-message'
        | 'h-followup'
        | 'h-handoff'
        | 'h-round'
        | 'h-audit'
        | 'h-decision'
        | 'h-paper'
        | 'h-submission'
        | 'h-project';
      readonly id: number | null;
      readonly jobId: number | null;
    };

/** 다른 플랫폼에 보낼 연구 결과(`GET /api/projects/:id/results`) */
export interface StudyResults {
  readonly title: string;
  /** 마크다운. 보낼 것이 없으면 빈 글 */
  readonly body: string;
  /** 끝난 실험이 만든 그림(프로젝트 폴더 기준 경로) */
  readonly figures: readonly string[];
}

/** 앞 연구에서 이어받을 수 있는 질문 */
export interface CarryQuestion {
  /** 결론이 나지 않은 주장, 에이전트가 남긴 후속 후보, 열린 할 일 */
  readonly kind: 'claim' | 'followup' | 'todo';
  readonly text: string;
}

/** 「다음 연구 시작」에서 고를 것(`GET /api/projects/:id/carry`) */
export interface CarryView {
  readonly questions: readonly CarryQuestion[];
  readonly references: number;
}
