import type { FlowView } from '@api/flow.ts';
import type {
  ApprovalView,
  AuditView,
  CheckNote,
  ClaimStatus,
  FileNode,
  FollowupView,
  GovernanceView,
  HarnessStatusView,
  HarnessTaskDetail,
  LoopView,
  ManagerMessageView,
  RecapView,
  RoleModels,
  RunView,
  SeriesLine,
  ServerView,
  TaskView,
} from '@api/harness.ts';
import type {
  ActionResult,
  MaintainOverview,
  MaintainStatus,
  MaintainSubmitBody,
  MaintainThread,
  MaintainTurnView,
} from '@api/maintain.ts';
import type { PaperView, PassKind } from '@api/paper.ts';
import { PLATFORMS_PATH } from '@api/peers.ts';
import type { CandidateState, ChatMode, CloseReason, JobKind, Stage, Verdict } from '@api/research.ts';
import type { ReviewBoard } from '@api/review.ts';
import type { SetupBrief, SetupView } from '@api/setup.ts';
import type { AttemptsView, BackupView, JournalView, ResearchMap } from '@api/study.ts';
import type { AiUseView, SubmissionBoard, SubmissionResult } from '@api/submission.ts';
import type {
  AcceptView,
  ActiveJobsView,
  CandidateView,
  CarryView,
  ChatChanges,
  ChatTurn,
  ClaimCheckView,
  ComparisonsView,
  CsvChartView,
  CsvView,
  ErrorBody,
  ExperimentDetailView,
  ExperimentView,
  FindingView,
  JobEventView,
  JobView,
  LiteratureRunView,
  OverviewView,
  PaperWatchView,
  PickedFolderView,
  ProjectView,
  QueueView,
  ReferenceGitView,
  ReferenceTextView,
  ReferenceView,
  ResearchMdView,
  StudyResults,
  SystemView,
  TextView,
  TodoView,
} from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import type { LoopPatch } from '../screens/settings/LoopFields.tsx';

/**
 * 서버 API 호출(경로 한 곳). 응답 모양은 서버와 함께 쓰는 `server/src/api/views.ts` 의 타입이다.
 * 본문은 JSON 이고, 오류는 모두 `{ ok: false, result }`(`ErrorBody`: 400, 403, 404, 409, 500)다.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function send(method: Method, url: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const init: RequestInit = { method, cache: 'no-store', ...(signal === undefined ? {} : { signal }) };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  try {
    return await fetch(appUrl(url), init);
  } catch (e) {
    if ((e as Error).name === 'AbortError') {
      throw e;
    }
    throw new ApiError(0, '서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인하세요.');
  }
}

async function readJson(res: Response): Promise<unknown> {
  if (!(res.headers.get('content-type') ?? '').includes('json')) {
    return undefined;
  }
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

function errorOf(res: Response, data: unknown): ApiError {
  const result = (data as Partial<ErrorBody> | undefined)?.result;
  return new ApiError(res.status, typeof result === 'string' ? result : `요청이 실패했습니다(HTTP ${res.status}).`);
}

async function call<T>(method: Method, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await send(method, url, body, signal);
  const data = await readJson(res);
  if (!res.ok || data === undefined) {
    throw errorOf(res, data);
  }
  return data as T;
}

const get = <T>(url: string, signal?: AbortSignal) => call<T>('GET', url, undefined, signal);
const post = <T>(url: string, body: unknown = {}) => call<T>('POST', url, body);

export interface UploadResult {
  readonly added: readonly ReferenceView[];
  readonly jobs: readonly JobView[];
  readonly errors: readonly { readonly name: string; readonly error: string }[];
}

export interface SetupState {
  readonly setup: SetupView | null;
}

interface RunBody {
  readonly run: LiteratureRunView | null;
}

const enc = encodeURIComponent;

/** 앞 연구에서 이어받을 것 */
export interface Carry {
  readonly from: number;
  readonly questions: readonly string[];
  readonly references: boolean;
}

export const api = {
  system: () => get<SystemView>('/api/system/status'),
  /** 플랫폼 전환 메뉴의 목록. 모양은 받는 쪽이 확인한다(`isPlatformsResponse`). */
  platforms: () => get<unknown>(PLATFORMS_PATH),

  /** 재시작 요청. 할 수 없으면 `ok: false` 와 이유가 온다(감시자 없음, 도는 작업). */
  restart: () => post<ActionResult>('/api/system/restart'),
  /** 「플랫폼 관리」 창. 활동은 실시간 알림(`maintain`)으로 온다. */
  maintain: {
    info: () => get<MaintainOverview>('/api/maintain'),
    status: () => get<MaintainStatus>('/api/maintain/status'),
    thread: (id: number) => get<MaintainThread>(`/api/maintain/threads/${id}`),
    submit: (body: MaintainSubmitBody) => post<MaintainTurnView>('/api/maintain', body),
    abort: (id: number) => post<ActionResult>(`/api/maintain/${id}/abort`),
    push: () => post<ActionResult>('/api/maintain/push'),
  },

  projects: {
    list: () => get<ProjectView[]>('/api/projects'),
    /** `overview`: 개요 초안을 바로 쓰게 한다. `setup`: 새 연구 시작하기(폴더가 없으면 만든다). */
    create: (path: string, name: string | null, options: { overview?: boolean; setup?: boolean; carry?: Carry }) =>
      post<{ project: ProjectView; job: JobView | null }>('/api/projects', { path, ...(name ? { name } : {}), ...options }),
    /** 이 PC 의 폴더 선택 창을 띄우고 고를 때까지 기다린다. `signal` 로 끊으면 창도 닫힌다. */
    pickFolder: (signal: AbortSignal) => call<PickedFolderView>('POST', '/api/projects/pick-folder', undefined, signal),
    update: (id: number, patch: { name?: string; allowedDomains?: readonly string[]; shellReadPaths?: readonly string[] }) =>
      call<ProjectView>('PATCH', `/api/projects/${id}`, patch),
    remove: (id: number) => call<{ ok: boolean }>('DELETE', `/api/projects/${id}`),
    close: (id: number, as: CloseReason, note: string) => post<ProjectView>(`/api/projects/${id}/close`, { as, note }),
    reopen: (id: number) => post<ProjectView>(`/api/projects/${id}/reopen`),
    /** 다음 연구가 이어받을 수 있는 것 */
    carry: (id: number, signal?: AbortSignal) => get<CarryView>(`/api/projects/${id}/carry`, signal),
    /** 다른 플랫폼에 보낼 연구 결과 */
    results: (id: number) => get<StudyResults>(`/api/projects/${id}/results`),
    overview: (id: number, signal?: AbortSignal) => get<OverviewView>(`/api/projects/${id}/overview`, signal),
    researchMd: (id: number) => get<ResearchMdView>(`/api/projects/${id}/research-md`),
    saveResearchMd: (id: number, text: string) => call<ResearchMdView>('PUT', `/api/projects/${id}/research-md`, { text }),
    setStage: (id: number, stage: Stage) => call<ProjectView>('PUT', `/api/projects/${id}/stage`, { stage }),
  },

  /** 새 연구 시작하기. 바꾸는 요청은 모두 바뀐 진행을 돌려준다(시작하지 않았으면 null). */
  setup: {
    get: (id: number, signal?: AbortSignal) => get<SetupState>(`/api/projects/${id}/setup`, signal),
    start: (id: number) => post<SetupState>(`/api/projects/${id}/setup`),
    brief: (id: number, brief: SetupBrief) => call<SetupState>('PUT', `/api/projects/${id}/setup/brief`, brief),
    claims: (id: number, feedback: string) => post<SetupState>(`/api/projects/${id}/setup/claims`, { feedback }),
    choose: (id: number, claim: string) => call<SetupState>('PUT', `/api/projects/${id}/setup/claim`, { claim }),
    unchoose: (id: number) => call<SetupState>('DELETE', `/api/projects/${id}/setup/claim`),
    draft: (id: number, feedback: string) => post<SetupState>(`/api/projects/${id}/setup/draft`, { feedback }),
    review: (id: number) => post<SetupState>(`/api/projects/${id}/setup/review`),
    build: (id: number) => post<SetupState>(`/api/projects/${id}/setup/build`),
    publish: (id: number, name: string) => post<SetupState>(`/api/projects/${id}/setup/publish`, { name }),
  },

  /** Claude 작업 접수(202, 작업 하나). */
  submit: {
    overview: (projectId: number) => post<JobView>(`/api/projects/${projectId}/jobs/overview`),
    status: (projectId: number) => post<JobView>(`/api/projects/${projectId}/jobs/status`),
    /** `onlyNew`: 아직 비교하지 않은 문헌만. */
    compare: (projectId: number, onlyNew: boolean) => post<JobView>(`/api/projects/${projectId}/jobs/compare`, { onlyNew }),
    /** 아직 원문과 견주지 않은 판단의 검증. 문헌마다 작업 하나. */
    verify: (projectId: number) => post<JobView[]>(`/api/projects/${projectId}/jobs/verify`),
    claimCheck: (projectId: number) => post<JobView>(`/api/projects/${projectId}/jobs/claim-check`),
    search: (projectId: number, keywords: readonly string[]) => post<JobView>(`/api/projects/${projectId}/jobs/search`, { keywords }),
  },

  todos: {
    add: (projectId: number, text: string) => post<TodoView>(`/api/projects/${projectId}/todos`, { text }),
    setDone: (id: number, done: boolean) => call<TodoView>('PATCH', `/api/todos/${id}`, { done }),
    remove: (id: number) => call<{ ok: boolean }>('DELETE', `/api/todos/${id}`),
  },

  findings: {
    list: (projectId: number, signal?: AbortSignal) => get<FindingView[]>(`/api/projects/${projectId}/findings`, signal),
    remove: (id: number) => call<{ ok: boolean }>('DELETE', `/api/findings/${id}`),
    add: (projectId: number, text: string) => post<FindingView>(`/api/projects/${projectId}/findings`, { text }),
  },

  references: {
    list: (projectId: number, signal?: AbortSignal) => get<ReferenceView[]>(`/api/projects/${projectId}/references`, signal),
    /** 주소(arXiv 번호, DOI)로 문헌 추가. */
    memo: (id: number, memo: string) => call<ReferenceView>('PUT', `/api/references/${id}/memo`, { memo }),
    byAddress: (projectId: number, address: string) => post<AcceptView>(`/api/projects/${projectId}/references/by-address`, { address }),
    /**
     * PDF 한 개 올리기. 하나도 못 넣으면 서버가 400 이지만 본문에 올리기 결과(`errors` 에 이유)도 함께 있어(오류 모양
     * `ok: false`, `result` 와 같이 온다) 그대로 돌려준다.
     * 그 밖의 오류(폴더 없음 등)는 던진다.
     */
    upload: async (projectId: number, file: File): Promise<UploadResult> => {
      const form = new FormData();
      form.append('file', file, file.name);
      const res = await send('POST', `/api/projects/${projectId}/references`, form);
      const data = (await readJson(res)) as Partial<UploadResult> | undefined;
      if (data !== undefined && Array.isArray(data.errors) && Array.isArray(data.added)) {
        return data as UploadResult;
      }
      if (res.status === 413) {
        throw new ApiError(413, '파일이 너무 큽니다.');
      }
      throw errorOf(res, data);
    },
    /** 링크만 있는 문헌에 PDF 붙이기. */
    attach: async (id: number, file: File): Promise<void> => {
      const form = new FormData();
      form.append('file', file, file.name);
      const res = await send('POST', `/api/references/${id}/pdf`, form);
      if (!res.ok) {
        throw res.status === 413 ? new ApiError(413, '파일이 너무 큽니다.') : errorOf(res, await readJson(res));
      }
    },
    git: (projectId: number, signal?: AbortSignal) => get<ReferenceGitView>(`/api/projects/${projectId}/references/git`, signal),
    scan: (projectId: number) => post<UploadResult>(`/api/projects/${projectId}/references/scan`),
    note: (id: number, signal?: AbortSignal) => get<{ text: string | null }>(`/api/references/${id}/note`, signal),
    text: (id: number, signal?: AbortSignal) => get<ReferenceTextView>(`/api/references/${id}/text`, signal),
    textUrl: (id: number) => `/api/references/${id}/text.md`,
    analyze: (id: number) => post<JobView>(`/api/references/${id}/analyze`),
    remove: (id: number) => call<{ ok: boolean }>('DELETE', `/api/references/${id}`),
  },

  /** 「선행연구 찾기」: 찾기, 추가, 분석, 비교를 서버가 잇는다. */
  literatureRun: {
    get: (projectId: number, signal?: AbortSignal) => get<RunBody>(`/api/projects/${projectId}/literature-run`, signal),
    start: (projectId: number) => post<RunBody>(`/api/projects/${projectId}/literature-run`),
    stop: (projectId: number) => post<RunBody>(`/api/projects/${projectId}/literature-run/stop`),
  },

  /** 새 논문 자동 검색. */
  watch: {
    get: (projectId: number, signal?: AbortSignal) => get<PaperWatchView>(`/api/projects/${projectId}/paper-watch`, signal),
    save: (projectId: number, w: Pick<PaperWatchView, 'keywords' | 'days' | 'runAt' | 'enabled'>) =>
      call<PaperWatchView>('PUT', `/api/projects/${projectId}/paper-watch`, w),
  },

  /** 참고 문헌 전부의 BibTeX 내려받기 주소(첨부 파일 `references.bib`). */
  bibUrl: (projectId: number) => `/api/projects/${projectId}/bib`,
  /** 보고서(Markdown) 내려받기 주소. */
  reportUrl: (projectId: number) => `/api/projects/${projectId}/report`,

  comparisons: (projectId: number, signal?: AbortSignal) => get<ComparisonsView>(`/api/projects/${projectId}/comparisons`, signal),

  claimCheck: (projectId: number, signal?: AbortSignal) => get<ClaimCheckView>(`/api/projects/${projectId}/claim-check`, signal),
  /** 방향 점검의 질문에 답한다. `choice` 는 선택지의 번호. */
  answerAsk: (projectId: number, askId: string, choice: number) =>
    post<ClaimCheckView>(`/api/projects/${projectId}/claim-check/asks/${askId}`, { choice }),
  /** 주장의 쉬운 이름과 뜻을 고친다. */
  renameClaim: (projectId: number, claim: string, name: string, meaning: string) =>
    call<ClaimCheckView>('PUT', `/api/projects/${projectId}/claim-check/names/${encodeURIComponent(claim)}`, { name, meaning }),

  candidates: {
    list: (projectId: number, state?: CandidateState, signal?: AbortSignal) =>
      get<CandidateView[]>(`/api/projects/${projectId}/candidates${state === undefined ? '' : `?state=${state}`}`, signal),
    accept: (id: number) => post<AcceptView>(`/api/candidates/${id}/accept`),
    dismiss: (id: number) => post<CandidateView>(`/api/candidates/${id}/dismiss`),
  },

  experiments: {
    list: (projectId: number, signal?: AbortSignal) => get<ExperimentView[]>(`/api/projects/${projectId}/experiments`, signal),
    create: (projectId: number, idea: string) => post<JobView>(`/api/projects/${projectId}/experiments`, { idea }),
    detail: (id: number, signal?: AbortSignal) => get<ExperimentDetailView>(`/api/experiments/${id}`, signal),
    approve: (id: number) => post<JobView>(`/api/experiments/${id}/approve`),
    feedback: (id: number, text: string) => post<JobView>(`/api/experiments/${id}/feedback`, { text }),
    discard: (id: number) => post<ExperimentView>(`/api/experiments/${id}/discard`),
    memo: (id: number, memo: string) => call<ExperimentView>('PUT', `/api/experiments/${id}/memo`, { memo }),
    verify: (id: number) => post<JobView>(`/api/experiments/${id}/verify`),
    verdict: (id: number, verdict: Verdict) => post<ExperimentView>(`/api/experiments/${id}/verdict`, { verdict }),
  },

  /** 프로젝트 폴더 안 파일 주소(그림 `<img src>`, PDF 열기, 내려받기). */
  fileUrl: (projectId: number, path: string, download = false) =>
    `/api/projects/${projectId}/file?path=${enc(path)}${download ? '&download=1' : ''}`,
  csv: (projectId: number, path: string) => get<CsvView>(`/api/projects/${projectId}/csv?path=${enc(path)}`),
  csvChart: (projectId: number, path: string) => get<CsvChartView>(`/api/projects/${projectId}/csv-chart?path=${enc(path)}`),
  text: (projectId: number, path: string) => get<TextView>(`/api/projects/${projectId}/text?path=${enc(path)}`),

  jobs: {
    active: () => get<ActiveJobsView>('/api/jobs/active'),
    ofProject: (projectId: number, kinds: readonly JobKind[] = [], limit = 30, signal?: AbortSignal) =>
      get<JobView[]>(`/api/projects/${projectId}/jobs?${kinds.length > 0 ? `kind=${kinds.join(',')}&` : ''}limit=${limit}`, signal),
    get: (id: number) => get<JobView>(`/api/jobs/${id}`),
    events: (id: number, after = 0, signal?: AbortSignal) =>
      get<JobEventView[]>(`/api/jobs/${id}/events${after > 0 ? `?after=${after}` : ''}`, signal),
    abort: (id: number) => post<{ aborted: boolean }>(`/api/jobs/${id}/abort`),
    /** 사용량 한도로 멈춘 작업 큐를 바로 다시 시작한다. */
    resume: () => post<QueueView>('/api/jobs/resume'),
    changes: (id: number) => get<ChatChanges>(`/api/jobs/${id}/changes`),
  },

  chat: {
    send: (projectId: number, message: string, mode: ChatMode) => post<ChatTurn>(`/api/projects/${projectId}/chat`, { message, mode }),
    reset: (projectId: number) => post<{ ok: boolean }>(`/api/projects/${projectId}/chat/reset`),
  },

  /** 대화 화면의 한 줄기: 대화 차례, 진행 에이전트의 글, 작업. */
  flow: (projectId: number, signal?: AbortSignal) => get<FlowView>(`/api/projects/${projectId}/flow`, signal),

  /** 실험을 돌릴 서버(모든 연구가 함께 쓴다). */
  servers: {
    list: (signal?: AbortSignal) => get<ServerView[]>('/api/servers', signal),
    add: (name: string, host: string) => post<ServerView>('/api/servers', { name, host }),
    remove: (id: number) => call<{ ok: boolean }>('DELETE', `/api/servers/${id}`),
    check: (id: number, dir: string) => post<ServerView>(`/api/servers/${id}/check`, { dir }),
  },

  /** 에이전트(하네스): 자동 진행, 말하기, 작업, 승인, 실험 실행, 기준 문서, 연구 폴더 파일(읽기만). */
  backup: {
    view: (signal?: AbortSignal) => get<BackupView>('/api/system/backup', signal),
    run: () => post<BackupView>('/api/system/backup'),
  },
  paper: {
    view: (projectId: number, signal?: AbortSignal) => get<PaperView>(`/api/projects/${projectId}/paper`, signal),
    start: (projectId: number, kind: PassKind) => post<PaperView>(`/api/projects/${projectId}/paper/${kind}`),
    /** 직접 확인한 이유를 남긴다. `reason` 이 null 이면 되돌린다. */
    accept: (projectId: number, key: string, reason: string | null) =>
      post<PaperView>(`/api/projects/${projectId}/paper/accept`, { key, reason }),
    freeze: (projectId: number, label: string, digest: string) =>
      post<PaperView>(`/api/projects/${projectId}/paper/versions`, { label, digest }),
  },
  submission: {
    board: (projectId: number, signal?: AbortSignal) => get<SubmissionBoard>(`/api/projects/${projectId}/submission`, signal),
    add: (projectId: number, input: { name: string; url: string; notice: string }) =>
      post<SubmissionBoard>(`/api/projects/${projectId}/venues`, input),
    /** `deadline` 이 null 이면 공고에서 다시 읽는다. */
    update: (projectId: number, venueId: number, input: { name: string; url: string; notice: string; deadline?: string | null }) =>
      call<SubmissionBoard>('PATCH', `/api/projects/${projectId}/venues/${venueId}`, input),
    remove: (projectId: number, venueId: number) => call<SubmissionBoard>('DELETE', `/api/projects/${projectId}/venues/${venueId}`),
    read: (projectId: number, venueId: number) => post<SubmissionBoard>(`/api/projects/${projectId}/venues/${venueId}/read`),
    form: (projectId: number, venueId: number, versionId: number) =>
      post<SubmissionBoard>(`/api/projects/${projectId}/venues/${venueId}/form`, { versionId }),
    sent: (projectId: number, venueId: number, input: { versionId: number; on: string; known: boolean }) =>
      post<SubmissionBoard>(`/api/projects/${projectId}/venues/${venueId}/submissions`, input),
    decide: (projectId: number, id: number, input: { result: SubmissionResult | null; on: string; note: string; dueOn: string }) =>
      call<SubmissionBoard>('PATCH', `/api/projects/${projectId}/submissions/${id}`, input),
    removeSent: (projectId: number, id: number) => call<SubmissionBoard>('DELETE', `/api/projects/${projectId}/submissions/${id}`),
    aiUse: (projectId: number, signal?: AbortSignal) => get<AiUseView>(`/api/projects/${projectId}/paper/ai-use`, signal),
    checklistUrl: (projectId: number, venueId: number) => `/api/projects/${projectId}/venues/${venueId}/checklist.md`,
    filesUrl: (projectId: number, no: number) => `/api/projects/${projectId}/paper/versions/${no}/files.zip`,
  },
  review: {
    board: (projectId: number, submissionId: number, signal?: AbortSignal) =>
      get<ReviewBoard>(`/api/projects/${projectId}/submissions/${submissionId}/review`, signal),
    receive: (projectId: number, submissionId: number, letter: string) =>
      call<ReviewBoard>('PUT', `/api/projects/${projectId}/submissions/${submissionId}/review`, { letter }),
    draft: (projectId: number, submissionId: number) =>
      post<ReviewBoard>(`/api/projects/${projectId}/submissions/${submissionId}/review/answers`),
    answer: (projectId: number, commentId: number, input: { answer: string; confirmed: boolean }) =>
      call<ReviewBoard>('PATCH', `/api/projects/${projectId}/review-comments/${commentId}`, input),
    letterUrl: (projectId: number, submissionId: number) => `/api/projects/${projectId}/submissions/${submissionId}/response.md`,
  },
  harness: {
    status: (projectId: number, signal?: AbortSignal) => get<HarnessStatusView>(`/api/projects/${projectId}/harness`, signal),
    settings: (projectId: number, patch: { autoMerge?: boolean; executor?: string; models?: RoleModels }) =>
      call<HarnessStatusView>('PATCH', `/api/projects/${projectId}/harness`, patch),
    loop: {
      view: (projectId: number, signal?: AbortSignal) => get<LoopView>(`/api/projects/${projectId}/harness/loop`, signal),
      configure: (projectId: number, patch: LoopPatch) => call<LoopView>('PATCH', `/api/projects/${projectId}/harness/loop`, patch),
      start: (projectId: number) => post<LoopView>(`/api/projects/${projectId}/harness/loop/start`),
      pause: (projectId: number, stopRuns: boolean) => post<LoopView>(`/api/projects/${projectId}/harness/loop/pause`, { stopRuns }),
      /** 하루 한도와 시간대를 넘겨 한 번만 더 진행한다. */
      once: (projectId: number) => post<LoopView>(`/api/projects/${projectId}/harness/loop/once`),
      release: (projectId: number, claim: string) => post<LoopView>(`/api/projects/${projectId}/harness/loop/claims/${enc(claim)}/release`),
    },
    /** 현황을 열었다고 알리고, 마지막으로 본 뒤에 바뀐 것을 받는다. */
    visit: (projectId: number) => post<{ recap: RecapView | null }>(`/api/projects/${projectId}/harness/visit`),
    visitDone: (projectId: number) => post<{ ok: boolean }>(`/api/projects/${projectId}/harness/visit/done`),
    audits: (projectId: number, signal?: AbortSignal) => get<AuditView[]>(`/api/projects/${projectId}/harness/audits`, signal),
    audit: (projectId: number) => post<AuditView>(`/api/projects/${projectId}/harness/audits`),
    checks: (projectId: number, approvalId: number, signal?: AbortSignal) =>
      get<CheckNote[]>(`/api/projects/${projectId}/harness/approvals/${approvalId}/checks`, signal),
    brief: (projectId: number, approvalId: number) =>
      post<{ ok: boolean }>(`/api/projects/${projectId}/harness/approvals/${approvalId}/brief`),
    map: (projectId: number, signal?: AbortSignal) => get<ResearchMap>(`/api/projects/${projectId}/harness/map`, signal),
    attempts: (projectId: number, signal?: AbortSignal) => get<AttemptsView>(`/api/projects/${projectId}/harness/attempts`, signal),
    journal: (projectId: number, month: string | null, signal?: AbortSignal) =>
      get<JournalView>(`/api/projects/${projectId}/harness/journal${month === null ? '' : `?month=${enc(month)}`}`, signal),
    journalUrl: (projectId: number, month: string) => `/api/projects/${projectId}/harness/journal.md?month=${enc(month)}`,
    governance: (projectId: number, signal?: AbortSignal) => get<GovernanceView>(`/api/projects/${projectId}/harness/governance`, signal),
    claims: (projectId: number, signal?: AbortSignal) => get<ClaimStatus[]>(`/api/projects/${projectId}/harness/claims`, signal),
    say: (projectId: number, text: string) =>
      post<{ message: ManagerMessageView; jobId: number }>(`/api/projects/${projectId}/harness/messages`, { text }),
    tasks: (projectId: number, signal?: AbortSignal) => get<TaskView[]>(`/api/projects/${projectId}/harness/tasks`, signal),
    task: (projectId: number, taskId: number, signal?: AbortSignal) =>
      get<HarnessTaskDetail>(`/api/projects/${projectId}/harness/tasks/${taskId}`, signal),
    cancelTask: (projectId: number, taskId: number) => post<{ ok: boolean }>(`/api/projects/${projectId}/harness/tasks/${taskId}/cancel`),
    approvals: (projectId: number, signal?: AbortSignal) => get<ApprovalView[]>(`/api/projects/${projectId}/harness/approvals`, signal),
    decide: (projectId: number, approvalId: number, approved: boolean, comment: string, choice: number | null) =>
      post<ApprovalView>(`/api/projects/${projectId}/harness/approvals/${approvalId}`, {
        approved,
        ...(comment ? { comment } : {}),
        ...(choice === null ? {} : { choice }),
      }),
    followups: (projectId: number, signal?: AbortSignal) => get<FollowupView[]>(`/api/projects/${projectId}/harness/followups`, signal),
    runs: (projectId: number, signal?: AbortSignal) => get<RunView[]>(`/api/projects/${projectId}/harness/runs`, signal),
    series: (projectId: number, runId: number, signal?: AbortSignal) =>
      get<SeriesLine[]>(`/api/projects/${projectId}/harness/runs/${runId}/series`, signal),
    log: (projectId: number, runId: number, signal?: AbortSignal) =>
      get<{ text: string }>(`/api/projects/${projectId}/harness/runs/${runId}/log`, signal),
    stopRun: (projectId: number, runId: number) => post<{ stopped: boolean }>(`/api/projects/${projectId}/harness/runs/${runId}/stop`),
    startNow: (projectId: number, runId: number) =>
      post<{ started: boolean }>(`/api/projects/${projectId}/harness/runs/${runId}/start-now`),
    files: (projectId: number, dir: string, signal?: AbortSignal) =>
      get<FileNode[]>(`/api/projects/${projectId}/harness/files?dir=${enc(dir)}`, signal),
    text: (projectId: number, path: string, signal?: AbortSignal) =>
      get<{ path: string; text: string | null; size: number; binary: boolean }>(
        `/api/projects/${projectId}/harness/text?path=${enc(path)}`,
        signal,
      ),
  },
};

/** 오류를 사람이 읽을 글로. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 요청을 취소해서 난 오류인가(화면을 옮기거나 다시 읽을 때). */
export function isAbort(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError';
}
