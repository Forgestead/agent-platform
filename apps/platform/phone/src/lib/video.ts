import type { Tone } from './format.ts';
import { href } from './route.ts';
import type { RawEvent } from './timeline.ts';

/** video 의 응답에서 쓰는 칸과 계산. 모양은 video `server/src/api/`(types, lecture, stage-data)를 따른다. */

export type StageName = 'PLAN' | 'SCRIPT' | 'SCENES';
export type Production = 'AI' | 'SHOOT';
export type Privacy = 'private' | 'unlisted' | 'public';

export interface VideoProject {
  readonly id: number;
  readonly name: string;
  readonly stage: string;
  readonly createdAt: number;
  readonly category: 'LECTURE' | 'TALK' | null;
  readonly briefs: number;
  readonly reviewPending: boolean;
  readonly openQuestions: number;
  readonly stages: Readonly<Record<StageName, { readonly version: number; readonly status: string } | null>>;
  readonly activeJob: { readonly id: number; readonly kind: string; readonly status: string } | null;
  /** 제작 방식(video 0.26.0 부터). 고르기 전이면 null */
  readonly production?: Production | null;
  /** 업로드하지 않고 마쳤다(video 0.26.0 부터) */
  readonly closed?: boolean;
  readonly lecture?: { readonly episodes: number };
}
export interface VideoAsset {
  readonly id: number;
  readonly file: string;
  readonly status: string;
  /** video 0.47.0 앞에는 없다 */
  readonly groupId?: number | null;
}
export interface VideoProjectDetail {
  readonly project: VideoProject;
  readonly materials: readonly VideoAsset[];
  readonly briefs: readonly VideoAsset[];
}
export interface VideoJob {
  readonly id: number;
  readonly projectId: number;
  readonly kind: string;
  readonly title: string;
  readonly status: string;
  readonly error: string | null;
  readonly createdAt: number;
  readonly finishedAt: number | null;
}
export interface VideoJobDetail {
  readonly job: VideoJob;
  readonly events: readonly RawEvent[];
}
/** 채팅 한 차례(`GET /api/projects/:id/chat`, video 0.16.0 부터). 모양은 video `server/src/api/chat.ts` */
export interface VideoChatTurn {
  readonly jobId: number;
  readonly message: string;
  readonly status: string;
  readonly answer: string | null;
  readonly error: string | null;
  readonly createdAt: number;
  /** 이 차례에 고친 것 */
  readonly changes: readonly { readonly label: string; readonly items: readonly string[]; readonly screen: string }[];
  /** 이 작업이 끝나면 이어서 한다 */
  readonly waitingFor: { readonly jobId: number; readonly title: string } | null;
  /** 기다리던 작업이 끝나 저절로 이어진 차례면 처음 차례 */
  readonly resumeOf: number | null;
}
/** 내용 검증(다른 에이전트가 노트, 자료와 대조한 결과). video 0.27.0 앞에는 없다 */
export interface VideoCheck {
  readonly id: number;
  readonly status: string;
  readonly summary: string | null;
  readonly findings: readonly {
    readonly quote: string;
    readonly verdict: string;
    readonly reason: string;
    readonly source: string;
    readonly suggestion: string;
  }[];
  readonly error: string | null;
}
/** 영상 검증: 정지 화면을 본 다른 에이전트의 지적과 프로그램이 잰 소리 */
export interface VideoReview {
  readonly status: string;
  readonly summary: string | null;
  readonly error: string | null;
  readonly findings: readonly {
    readonly scene: string | null;
    readonly kind: string;
    readonly reason: string;
    readonly suggestion: string;
  }[];
  readonly opinions: readonly { readonly text: string }[];
}
/** 공개 준비: 업로드하기 전에 고르는 썸네일과 제목 */
export interface VideoKit {
  readonly thumbnails: readonly { readonly text: string; readonly why: string; readonly url: string }[];
  readonly titles: readonly { readonly title: string; readonly why: string }[];
  /** null 이면 직접 업로드한 그림 */
  readonly thumbnail: number | null;
  readonly title: number;
  readonly ownImageUrl: string | null;
}
/** 본편을 짧게 요약한 세로 영상 */
export interface VideoShort {
  readonly state: string;
  readonly error: string | null;
  /** 본편과 함께 업로드한다 */
  readonly use: boolean;
  readonly video: {
    readonly seconds: number;
    readonly videoUrl: string;
    readonly titles: readonly { readonly title: string; readonly why: string }[];
    readonly title: number;
    readonly beats: readonly { readonly say: string }[];
    /** AI 검증이 찾았지만 고치지 못한 문제. video 0.44.0 앞에는 없다 */
    readonly issues?: readonly string[];
  } | null;
}
export interface Episode {
  readonly id: number;
  /** 승인한 대본으로 만든 영상(프로젝트에 하나)이면 `SCRIPT`. video 0.26.0 앞에는 없다 */
  readonly source?: 'NOTES' | 'SCRIPT';
  /** 사람이 넣은 완성 파일 */
  readonly ownVideo?: boolean;
  /** 나눈 자료의 묶음. video 0.47.0 앞에는 없다 */
  readonly groupId?: number | null;
  readonly title: string;
  readonly goal: string;
  readonly targetSec: number;
  readonly status: string;
  /** 업로드 작업이 아직 줄에서 기다린다. video 0.38.2 앞에는 없다 */
  readonly uploadWaiting?: boolean;
  readonly error: string | null;
  readonly visual: {
    readonly title?: string;
    readonly scenes: readonly {
      readonly id: string;
      readonly heading: string | null;
      readonly beats: readonly { readonly say: string }[];
    }[];
  } | null;
  readonly check?: VideoCheck | null;
  /** video 0.39.0 앞에는 없다 */
  readonly review?: VideoReview | null;
  /** video 0.42.0 앞에는 없다 */
  readonly kit?: VideoKit | null;
  /** video 0.43.0 앞에는 없다 */
  readonly short?: VideoShort | null;
  readonly videoSec: number | null;
  readonly youtube: {
    readonly url: string;
    readonly privacy: Privacy;
    /** 예약한 공개 시각. video 0.28.0 앞에는 없다 */
    readonly publishAt?: number | null;
  } | null;
  readonly createdAt: number;
}
export interface LectureSettings {
  readonly approveTopics: boolean;
  readonly approveScripts: boolean;
  /** video 0.27.0 앞에는 없다 */
  readonly checkContent?: boolean;
  /** video 0.39.0 앞에는 없다 */
  readonly checkVideo?: boolean;
  readonly autoUpload: boolean;
  /** 썸네일과 제목을 확인한 뒤 업로드한다. video 0.42.0 앞에는 없다 */
  readonly approvePublish?: boolean;
  /** video 0.43.0 앞에는 없다 */
  readonly makeShorts?: boolean;
}
/** 자료를 한 번 넣은 것과 거기서 나눈 영상들 */
export interface VideoGroup {
  readonly id: number;
  readonly name: string;
  /** 나눈 영상을 만들지 사람이 정하기를 기다린다 */
  readonly waiting: boolean;
  readonly splitting: boolean;
  readonly error: string | null;
}
export interface Lecture {
  readonly settings: LectureSettings;
  readonly episodes: readonly Episode[];
  /** video 0.47.0 앞에는 없다 */
  readonly groups?: readonly VideoGroup[];
}
export interface StageView {
  readonly versions: readonly {
    readonly id: number;
    readonly version: number;
    readonly status: string;
    readonly createdAt: number;
    readonly check?: VideoCheck | null;
  }[];
  readonly currentId: number | null;
  readonly questions: readonly {
    readonly id: number;
    readonly text: string;
    readonly why: string;
    readonly answer: string | null;
    readonly status: string;
  }[];
  readonly actions: { readonly approve: string | null; readonly feedback: string | null; readonly run: string | null };
  readonly activeJob: VideoJob | null;
}

const JOB_KINDS: Readonly<Record<string, string>> = {
  MATERIAL: '자료 분석',
  PLAN: '기획',
  SCRIPT: '대본',
  SCENES: '장면',
  REVISE: '피드백 반영',
  TOPICS: '영상으로 나누기',
  NAMES: '재생목록 이름 추천',
  EPISODE: '영상 대본',
  RENDER: '영상 생성',
  UPLOAD: '유튜브 업로드',
  CHAT: '채팅',
  CHECK: '내용 검증',
  REVIEW: '영상 검증',
  PUBLISH: '공개 준비',
  SHORT: '쇼츠',
};
const EPISODES: Readonly<Record<string, { readonly label: string; readonly tone: Tone }>> = {
  PLANNED: { label: '주제 확정', tone: 'muted' },
  WRITING: { label: '대본 작성 중', tone: 'run' },
  WRITTEN: { label: '대본 완료', tone: 'wait' },
  CHECKING: { label: '내용 검증 중', tone: 'run' },
  REVIEWING: { label: '영상 검증 중', tone: 'run' },
  RENDERING: { label: '영상 생성 중', tone: 'run' },
  RENDERED: { label: '영상 완료', tone: 'wait' },
  PREPARING: { label: '공개 준비 중', tone: 'run' },
  UPLOADING: { label: '업로드 중', tone: 'run' },
  UPLOADED: { label: '업로드 완료', tone: 'done' },
  FAILED: { label: '실패', tone: 'fail' },
};
export const STAGES: readonly { readonly name: StageName; readonly label: string }[] = [
  { name: 'PLAN', label: '기획' },
  { name: 'SCRIPT', label: '대본' },
  { name: 'SCENES', label: '장면' },
];
export const VERSION_STATUS: Readonly<Record<string, { readonly label: string; readonly tone: Tone }>> = {
  DRAFT: { label: '승인 대기', tone: 'wait' },
  APPROVED: { label: '승인함', tone: 'done' },
  SUPERSEDED: { label: '이전 버전', tone: 'muted' },
  STALE: { label: '이전 단계가 바뀜', tone: 'wait' },
};
export const PRIVACY: Readonly<Record<Privacy, string>> = { private: '비공개', unlisted: '일부 공개', public: '공개' };

export const videoJobKind = (k: string): string => JOB_KINDS[k] ?? k;
export const episodeStatus = (s: string): { readonly label: string; readonly tone: Tone } => EPISODES[s] ?? { label: s, tone: 'muted' };

/** 폰에서 프로젝트 안을 가르는 보기. 이름은 video 화면 이름(`server/src/api/screens.ts`)과 같다 */
export const VIEWS = ['lecture', 'plan', 'script', 'scenes'] as const;
export type VideoView = (typeof VIEWS)[number];
export const viewOf = (s: string | null | undefined): VideoView | null => VIEWS.find((v) => v === s) ?? null;
/** 단계와 보기는 이름이 같고 대소문자만 다르다 */
export const viewOfStage = (s: StageName): VideoView => s.toLowerCase() as VideoView;
export const stageOfView = (v: VideoView): StageName | null => STAGES.find((s) => viewOfStage(s.name) === v)?.name ?? null;

/** 채팅이 고친 것을 보고 승인하는 폰 화면. 폰에 따로 없는 화면(자료, 마무리)이면 프로젝트 첫 화면 */
export function changeHref(project: number, screen: string): string {
  const view = viewOf(screen);
  return view === null ? href('video', project) : href('video', project, view);
}

export type EpisodeAction = 'render' | 'rerender' | 'upload' | 'reupload' | 'write' | 'publish' | 'unpublish' | 'unschedule';
export const EPISODE_ACTIONS: Readonly<Record<EpisodeAction, string>> = {
  render: '대본 승인하고 영상 만들기',
  rerender: '영상 다시 만들기',
  upload: '유튜브에 업로드',
  reupload: '다시 업로드',
  write: '대본과 화면 다시 만들기',
  publish: '공개하기',
  unpublish: '비공개로 바꾸기',
  unschedule: '공개 예약 취소',
};
const EPISODE_BUSY = new Set(['WRITING', 'CHECKING', 'REVIEWING', 'RENDERING', 'PREPARING', 'UPLOADING']);
export const episodeBusy = (e: Episode): boolean => EPISODE_BUSY.has(e.status);

/** 공개를 예약해 둔 영상: 시각이 되면 유튜브가 공개한다 */
export const isScheduled = (e: Episode): boolean => e.youtube?.publishAt != null;

/** 편에서 누를 수 있는 것. 첫째가 주 단추다(video 화면 `web/src/lib/lecture.ts` 의 `episodeActions` 와 같은 규칙). */
export function episodeActions(e: Episode, youtube: boolean): readonly EpisodeAction[] {
  if (episodeBusy(e)) {
    return [];
  }
  const out: EpisodeAction[] = [];
  const hasVideo = e.videoSec !== null;
  if (e.youtube !== null && e.status === 'UPLOADED') {
    if (isScheduled(e)) {
      out.push('unschedule');
    }
    out.push(e.youtube.privacy === 'public' ? 'unpublish' : 'publish');
  }
  if (e.visual !== null && !hasVideo) {
    out.push('render');
  }
  if (hasVideo && youtube) {
    if (e.youtube === null) {
      out.push('upload');
    } else if (e.status !== 'UPLOADED') {
      out.push('reupload');
    }
  }
  if (e.visual !== null && hasVideo) {
    out.push('rerender');
  }
  if (e.ownVideo !== true && (e.status === 'PLANNED' || e.status === 'FAILED' || e.visual !== null)) {
    out.push('write');
  }
  return out;
}

/** 승인한 대본으로 만든 영상은 다시 쓰는 것이 화면 구성이다 */
export const isSingle = (e: Episode): boolean => e.source === 'SCRIPT';
export const episodeTitle = (e: Episode): string => (e.ownVideo === true ? e.title : (e.visual?.title ?? e.title));
const SINGLE_LABELS: Readonly<Partial<Record<string, string>>> = {
  PLANNED: '제작 전',
  WRITING: '화면 구성 중',
  WRITTEN: '화면 구성 완료',
  render: '승인하고 영상 만들기',
  write: '화면 다시 구성',
};
export const episodeLabel = (e: Episode): string =>
  e.uploadWaiting === true ? '업로드 대기 중' : ((isSingle(e) ? SINGLE_LABELS[e.status] : undefined) ?? episodeStatus(e.status).label);
export const episodeTone = (e: Episode): Tone => (e.uploadWaiting === true ? 'wait' : episodeStatus(e.status).tone);
/** 영상을 만들기 전에 사람이 볼 검증: 지적이 있거나 검증을 끝내지 못했다 */
export const needsLook = (c: VideoCheck | null | undefined): boolean => c?.status === 'FOUND' || c?.status === 'FAILED';
export const REVIEW_KINDS: Readonly<Record<string, string>> = {
  OVERLAP: '겹침',
  CUT: '잘림',
  UNREADABLE: '읽기 어려움',
  MISMATCH: '말과 다름',
  SILENCE: '긴 침묵',
  LEVEL: '소리 크기',
};
/** 화면을 고쳐 풀 수 없는 지적(서버 `fixable` 과 같다) */
export const reviewFixes = (r: VideoReview): readonly number[] => r.findings.flatMap((f, i) => (f.kind === 'LEVEL' ? [] : [i]));
export const reviewWaits = (r: VideoReview | null | undefined): boolean => r?.status === 'FOUND' || r?.status === 'FAILED';
export function reviewLabel(r: VideoReview): { readonly label: string; readonly tone: Tone } {
  switch (r.status) {
    case 'FOUND':
      return { label: `지적 ${r.findings.length}개`, tone: 'wait' };
    case 'PASSED':
      return { label: '지적 없음', tone: 'done' };
    case 'ACCEPTED':
      return { label: '그대로 두기로 함', tone: 'muted' };
    case 'RUNNING':
      return { label: '검증 중', tone: 'run' };
    case 'FIXING':
      return { label: '지적 반영 중', tone: 'run' };
    default:
      return { label: '검증 실패', tone: 'fail' };
  }
}
export const VERDICTS: Readonly<Record<string, string>> = { CONFLICT: '자료와 다름', UNSUPPORTED: '근거 없음', OVERSTATED: '과장' };
export function checkLabel(c: VideoCheck): { readonly label: string; readonly tone: Tone } {
  if (c.status === 'FOUND') {
    return { label: `지적 ${c.findings.length}개`, tone: 'wait' };
  }
  return c.status === 'PASSED'
    ? { label: '지적 없음', tone: 'done' }
    : c.status === 'RUNNING'
      ? { label: '검증 중', tone: 'run' }
      : { label: '검증 실패', tone: 'fail' };
}
export const actionLabel = (e: Episode, a: EpisodeAction): string =>
  (a === 'render' && (needsLook(e.check) || reviewWaits(e.review)) ? '그대로 영상 만들기' : undefined) ??
  (isSingle(e) ? SINGLE_LABELS[a] : undefined) ??
  EPISODE_ACTIONS[a];

/** 대본을 승인했는데 제작 방식을 고르지 않았다. 0.26.0 앞의 video 는 이 칸을 주지 않는다 */
export const productionWaiting = (p: VideoProject): boolean =>
  p.production === null && p.closed !== true && p.stages.SCRIPT?.status === 'APPROVED' && p.lecture?.episodes === 0;

export const topicsWaiting = (l: Lecture): boolean =>
  l.groups !== undefined
    ? l.groups.some((g) => g.waiting && !g.splitting)
    : l.settings.approveTopics && l.episodes.some((e) => !isSingle(e) && e.status === 'PLANNED') && !l.episodes.some(episodeBusy);

/** 묶음 없이 올려 둔 노트의 수. video 0.47.0 앞에는 묶음이 없어 모두 센다 */
export const looseNotes = (briefs: VideoProjectDetail['briefs']): number => briefs.filter((b) => b.groupId == null).length;

/** 묶음마다 나눈 영상 목록. 묶음이 없는 영상은 끝에 이름 없이 둔다 */
export function grouped(l: Lecture): readonly { readonly group: VideoGroup | null; readonly list: readonly Episode[] }[] {
  const groups = l.groups ?? [];
  const rest = l.episodes.filter((e) => !groups.some((g) => g.id === e.groupId));
  return [
    ...groups.map((group) => ({ group, list: l.episodes.filter((e) => e.groupId === group.id) })),
    ...(rest.length > 0 ? [{ group: null, list: rest }] : []),
  ];
}

/** 노트를 영상으로 나눌 수 없는 이유. 되면 null */
export function splitBlocked(l: Lecture, notes: number, busy: boolean): string | null {
  if (notes === 0) {
    return '노트를 먼저 업로드하세요.';
  }
  if (busy || l.episodes.some(episodeBusy)) {
    return '작업이 끝난 뒤 할 수 있습니다.';
  }
  return l.groups === undefined && l.episodes.some((e) => e.visual !== null) ? '대본을 만든 영상이 있어 다시 나눌 수 없습니다.' : null;
}
