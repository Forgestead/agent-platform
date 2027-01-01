/**
 * API 응답 타입 — 서버와 화면(`web/`)이 함께 쓴다. 이 폴더의 파일은 같은 폴더의 파일과 core `api/` 의 응답 파일만
 * 가져온다(`test/api-contract.test.ts`).
 * 시각은 모두 밀리초(UTC) 숫자다.
 */
import type { QueueView } from '@forgestead/agent-core/api/jobs.ts';

import type { CheckView } from './check.ts';
import type { LookName, MusicName } from './looks.ts';
import type { MaintainChange } from './maintain.ts';
import type { ProjectRoute } from './screens.ts';
import type {
  AssetKind,
  AssetStatus,
  Category,
  Feedback,
  JobKind,
  MaterialNotes,
  OutputStatus,
  Production,
  ProjectStage,
  QuestionStatus,
  StageData,
  StageName,
  VersionDiff,
} from './stage-data.ts';
import type { VideoState } from './video-steps.ts';

/** 자동 진행의 시간대와 하루 한도(`/api/settings/auto`) */
export type { AutoLimits, AutoLimitsView } from '@forgestead/agent-core/api/auto.ts';

/** 작업 줄의 상태(core `api/jobs.ts`). */
export type { QueueView };

/** 실패 응답: `{ ok: false, result: '이유' }`(HTTP 400·403·404·409·413·500). */
export interface ErrorBody {
  readonly ok: false;
  readonly result: string;
}

export interface SystemStatus {
  readonly version: string;
  readonly home: string;
  /** 설정한 모델(비었으면 Claude Code 기본). */
  readonly model: string | null;
  readonly effort: string | null;
  readonly queue: QueueView;
  /** 자동으로 이어지는 작업을 시작하지 않는 이유(통합 화면의 배분, 기다리는 작업을 막은 한도). 없으면 null. */
  readonly hold: string | null;
  /** 이 프로세스를 띄운 시각(밀리초). 화면이 「재시작」 뒤 새 프로세스를 알아본다. */
  readonly startedAt: number;
  /** 올리기 상한(바이트). 화면이 올리기 전에 크기를 본다. */
  readonly limits: {
    /** 자료 파일 하나(서버 검사, HTTP 상한과 같은 상수 — 200MB, 설계 6.4). */
    readonly materialMaxBytes: number;
    /** 설명 파일 하나. */
    readonly briefMaxBytes: number;
  };
}

/** 재생목록에 든 영상의 수. */
export interface PlaylistProgress {
  readonly episodes: number;
  /** 영상이 있는 것. */
  readonly videos: number;
  readonly uploaded: number;
  readonly published: number;
  /** 사람이 볼 차례인 것: 승인, 검증의 지적, 공개 준비, 공개 확인, 나눈 영상 고르기. */
  readonly waiting: number;
  /** 작업이 실패한 것. */
  readonly failed: number;
  /** 지금 할 일 한 줄과 그 화면. 할 일이 없으면 null. */
  readonly next: PlaylistNext | null;
}

export interface PlaylistNext {
  /** `wait` 는 사람이 확인할 것, `start` 는 사람이 시작할 것, `run` 은 작업이 도는 것, `err` 는 실패한 것. */
  readonly kind: 'wait' | 'run' | 'err' | 'start';
  readonly text: string;
  readonly route: ProjectRoute;
}

/** 기획부터 만드는 영상의 화면. */
export type ScreenLocks = Readonly<Record<'plan' | 'script' | 'scenes' | 'finish', string | null>>;

export interface ProjectSummary {
  readonly id: number;
  readonly name: string;
  readonly stage: ProjectStage;
  readonly createdAt: number;
  /** 프로젝트 폴더가 없어졌다. */
  readonly folderMissing: boolean;
  readonly materials: { readonly total: number; readonly done: number; readonly analyzing: number; readonly failed: number };
  readonly briefs: number;
  /** 영상 분류(null 이면 분류 없음). */
  readonly category: Category | null;
  /** 목표 길이(초, null 이면 Claude 가 정한다). */
  readonly targetSec: number | null;
  /** 말하기 속도(초당 글자, null 이면 기본 초당 7자). */
  readonly speechRate: number | null;
  /** AI 목소리의 Google 이름(`VOICES`). null 이면 설정의 기본 목소리. */
  readonly voice: string | null;
  /** 시리즈의 색과 배경 음악. 고르지 않은 옛 프로젝트는 처음 것. */
  readonly look: LookName;
  readonly music: MusicName;
  /** 보드에서 프로젝트를 나누는 태그(붙인 순서). */
  readonly tags: readonly string[];
  /** 분류와 목표 길이를 지금 바꿀 수 없으면 이유(단계 작업이 줄에 있거나 도는 중). null 이면 바꿀 수 있다. */
  readonly settingsBlocked: string | null;
  /** 사람의 검토를 기다리는 판이 있다(현재 판이 DRAFT). */
  readonly reviewPending: boolean;
  readonly openQuestions: number;
  /** 단계마다 현재 판의 판 번호와 상태(없으면 null). */
  readonly stages: Readonly<Record<StageName, { readonly version: number; readonly status: OutputStatus } | null>>;
  /** 제작 방식(null 이면 고르기 전). */
  readonly production: Production | null;
  /** 업로드하지 않고 마친 프로젝트. */
  readonly closed: boolean;
  /** 재생목록의 진행(영상이 없으면 모두 0). */
  readonly lecture: PlaylistProgress;
  /** 기획부터 만드는 영상. 아직 없으면 null. */
  readonly script: VideoState | null;
  /** 목록 카드의 그림: 가장 나중 영상의 썸네일이나 첫 그림. 영상이 없으면 null. */
  readonly coverUrl: string | null;
  /** 아직 열 수 없는 화면과 그 이유(먼저 할 일). 열 수 있으면 null. 만든 것이 있으면 늘 열린다. */
  readonly locks: ScreenLocks;
  /** 줄에 있거나 도는 작업 중 가장 앞의 것. */
  readonly activeJob: { readonly id: number; readonly kind: JobKind; readonly status: 'QUEUED' | 'RUNNING' } | null;
}

export interface AssetView {
  readonly id: number;
  readonly projectId: number;
  readonly kind: AssetKind;
  readonly file: string;
  /** 프로젝트 폴더 기준 경로(`materials/a.pdf`, `briefs/설명.md`). */
  readonly path: string;
  readonly mime: string;
  readonly pages: number | null;
  readonly extractedFile: string | null;
  readonly status: AssetStatus;
  readonly analysis: MaterialNotes | null;
  /** 사람이 붙인 짧은 코멘트(없으면 null). 다음 실행부터 프롬프트에 실린다. */
  readonly comment: string | null;
  readonly error: string | null;
  readonly jobId: number | null;
  readonly size: number | null;
  /** 넣은 묶음. 묶음 없이 올렸으면 null(모든 영상이 함께 쓴다). */
  readonly groupId: number | null;
  readonly createdAt: number;
}

/** 설명 하나(편집기용 글 포함). */
export interface BriefView extends AssetView {
  readonly text: string;
}

export interface QuestionView {
  readonly id: number;
  readonly stage: StageName;
  readonly text: string;
  readonly why: string;
  readonly answer: string | null;
  readonly status: QuestionStatus;
  readonly jobId: number | null;
  readonly createdAt: number;
  readonly answeredAt: number | null;
}

export interface VersionView {
  readonly id: number;
  readonly stage: StageName;
  readonly version: number;
  readonly status: OutputStatus;
  readonly data: StageData;
  readonly feedback: Feedback | null;
  readonly jobId: number | null;
  readonly createdAt: number;
  /** 바로 앞 판과 비교. */
  readonly diff: VersionDiff;
  /** 내용 검증(대본만). 검증하지 않았으면 null. */
  readonly check: CheckView | null;
  /** 서버가 만든 단계 문서(프로젝트 폴더 기준). */
  readonly markdownPath: string;
}

/** 단계 화면 하나(기획·대본·장면)에 필요한 것. */
export interface StageView {
  readonly projectId: number;
  readonly stage: StageName;
  /** 새 판부터. */
  readonly versions: readonly VersionView[];
  /** 현재 판 id(SUPERSEDED 가 아닌 가장 높은 판). */
  readonly currentId: number | null;
  /** 이 단계의 질문(열린 것 먼저). */
  readonly questions: readonly QuestionView[];
  /** 앞 단계의 승인된 판(대본·장면 화면이 구성 이름·목표 길이를 보여 준다). */
  readonly upstream: { readonly plan: VersionView | null; readonly script: VersionView | null };
  /** 승인·피드백·실행을 지금 할 수 있는가, 못 하면 이유. */
  readonly actions: {
    readonly approve: string | null;
    readonly feedback: string | null;
    readonly run: string | null;
  };
  /** 이 단계의 작업 중 줄에 있거나 도는 것. */
  readonly activeJob: JobView | null;
  /** 이 단계의 마지막 작업(끝난 것 포함). 실패 이유를 보여 준다. */
  readonly lastJob: JobView | null;
}

export interface ProjectDetail {
  readonly project: ProjectSummary;
  readonly materials: readonly AssetView[];
  readonly briefs: readonly AssetView[];
  /** 기획을 시작할 수 없으면 이유(null 이면 시작할 수 있다). */
  readonly planBlocked: string | null;
}

export type JobStatusName = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED' | 'ABORTED';

export interface JobView {
  readonly id: number;
  readonly projectId: number;
  readonly kind: JobKind;
  /** 이 작업이 다루는 단계(다시 하기는 고치는 단계, 자료 분석이면 null). 화면이 작업의 화면을 찾는 데 쓴다. */
  readonly stage: StageName | null;
  /** 이 작업이 다루는 영상. 영상 작업이 아니면 null. */
  readonly episodeId: number | null;
  readonly title: string;
  readonly status: JobStatusName;
  readonly error: string | null;
  readonly result: unknown;
  readonly createdAt: number;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  readonly tokens: { readonly input: number; readonly output: number; readonly cacheRead: number; readonly cacheCreate: number };
  readonly costUsd: number | null;
}

export type JobEventKindName = 'TOOL' | 'TOOL_RESULT' | 'TEXT' | 'ERROR' | 'INFO';

export interface JobEventView {
  readonly id: number;
  readonly jobId: number;
  readonly at: number;
  readonly kind: JobEventKindName;
  readonly message: string;
  readonly detail: string | null;
  readonly toolUseId: string | null;
}

export type RecordWhat = 'project' | 'asset' | 'stage' | 'question' | 'episode' | 'chat' | 'topic' | 'youtube';

/** 기록 변경 알림(SSE `record`). */
export interface RecordChange {
  /** 주제 후보(`topic`)와 유튜브 연결(`youtube`)은 프로젝트에 속하지 않아 0 이다. */
  readonly projectId: number;
  readonly what: RecordWhat;
  readonly stage?: StageName;
  /** 바뀐 행의 id(판·자료·질문). */
  readonly id?: number;
}

/**
 * SSE(`/api/events`) 메시지. 이벤트 이름은 `type` 과 같다.
 * - `job`: 작업 상태·토큰이 바뀌었다
 * - `activity`: 작업 활동 이벤트 하나
 * - `queue`: 줄 상태(멈춤·재개)
 * - `record`: 기록이 바뀌었다
 * - `maintain`: 「플랫폼 관리」 요청의 상태나 활동
 */
export type ServerEvent =
  | { readonly type: 'job'; readonly job: JobView }
  | { readonly type: 'activity'; readonly event: JobEventView }
  | { readonly type: 'queue'; readonly status: QueueView }
  | { readonly type: 'record'; readonly change: RecordChange }
  | { readonly type: 'maintain'; readonly change: MaintainChange };

/** 올리기에서 거부한 파일. 이유에는 파일 이름이 없다 — 보일 때 `rejectionText`(./upload-text.ts)로 붙인다. */
export interface Rejection {
  readonly file: string;
  readonly reason: string;
}

/** 자료·설명 올리기 결과. 파일마다 따로 검사해, 받은 것과 거부한 것(이유)을 함께 돌려준다. */
export interface UploadResult {
  readonly added: readonly AssetView[];
  readonly rejected: readonly Rejection[];
}

/** 작업 하나와 그 활동 이벤트(오래된 것부터). */
export interface JobDetail {
  readonly job: JobView;
  readonly events: readonly JobEventView[];
}
