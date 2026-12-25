import { clip, isLive, jobStatus, type Tone } from './format.ts';
import type { Get, HomeItem, HomeView } from './home.ts';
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
export interface Episode {
  readonly id: number;
  /** 승인한 대본으로 만든 영상(프로젝트에 하나)이면 `SCRIPT`. video 0.26.0 앞에는 없다 */
  readonly source?: 'NOTES' | 'SCRIPT';
  /** 사람이 넣은 완성 파일 */
  readonly ownVideo?: boolean;
  readonly number: number;
  readonly title: string;
  readonly goal: string;
  readonly targetSec: number;
  readonly status: string;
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
  readonly autoUpload: boolean;
}
export interface Lecture {
  readonly settings: LectureSettings;
  readonly episodes: readonly Episode[];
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
  TOPICS: '주제 나누기',
  EPISODE: '영상 대본',
  RENDER: '영상 생성',
  UPLOAD: '유튜브 업로드',
  CHAT: '채팅',
  CHECK: '내용 검증',
};
const EPISODES: Readonly<Record<string, { readonly label: string; readonly tone: Tone }>> = {
  PLANNED: { label: '주제 확정', tone: 'muted' },
  WRITING: { label: '대본 작성 중', tone: 'run' },
  WRITTEN: { label: '대본 완료', tone: 'wait' },
  CHECKING: { label: '내용 검증 중', tone: 'run' },
  RENDERING: { label: '영상 생성 중', tone: 'run' },
  RENDERED: { label: '영상 완료', tone: 'wait' },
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
  write: '대본, 화면 다시 쓰기',
  publish: '공개로 바꾸기',
  unpublish: '비공개로 되돌리기',
  unschedule: '공개 예약 취소',
};
const EPISODE_BUSY = new Set(['WRITING', 'CHECKING', 'RENDERING', 'UPLOADING']);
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

/** 대본으로 만든 영상은 편 번호가 없고, 다시 쓰는 것은 화면 구성이다 */
export const isSingle = (e: Episode): boolean => e.source === 'SCRIPT';
export const episodeTitle = (e: Episode): string => {
  const title = e.ownVideo === true ? e.title : (e.visual?.title ?? e.title);
  return isSingle(e) ? title : `${e.number}편: ${title}`;
};
const SINGLE_LABELS: Readonly<Partial<Record<string, string>>> = {
  PLANNED: '제작 전',
  WRITING: '화면 구성 중',
  WRITTEN: '화면 구성 완료',
  render: '승인하고 영상 만들기',
  write: '화면 다시 구성',
};
export const episodeLabel = (e: Episode): string => (isSingle(e) ? SINGLE_LABELS[e.status] : undefined) ?? episodeStatus(e.status).label;
/** 영상을 만들기 전에 사람이 볼 검증: 지적이 있거나 검증을 끝내지 못했다 */
export const needsLook = (c: VideoCheck | null | undefined): boolean => c?.status === 'FOUND' || c?.status === 'FAILED';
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
  (a === 'render' && needsLook(e.check) ? '그대로 영상 만들기' : undefined) ??
  (isSingle(e) ? SINGLE_LABELS[a] : undefined) ??
  EPISODE_ACTIONS[a];

/** 대본을 승인했는데 제작 방식을 고르지 않았다. 0.26.0 앞의 video 는 이 칸을 주지 않는다 */
export const productionWaiting = (p: VideoProject): boolean =>
  p.production === null && p.closed !== true && p.stages.SCRIPT?.status === 'APPROVED' && p.lecture?.episodes === 0;

export const topicsWaiting = (l: Lecture): boolean =>
  l.settings.approveTopics && l.episodes.some((e) => !isSingle(e) && e.status === 'PLANNED') && !l.episodes.some(episodeBusy);

/** 주제를 (다시) 나눌 수 없는 이유. 되면 null */
export function splitBlocked(l: Lecture, notes: number, busy: boolean): string | null {
  if (notes === 0) {
    return '정리 노트를 먼저 올리세요.';
  }
  if (busy || l.episodes.some(episodeBusy)) {
    return '작업이 끝난 뒤 할 수 있습니다.';
  }
  return l.episodes.some((e) => e.visual !== null) ? '대본을 쓴 편이 있어 다시 나눌 수 없습니다.' : null;
}

/** 강의에서 사람이 할 일. 자동으로 넘어가게 둔 것은 빼고 센다. */
export function lectureTodo(p: VideoProject, l: Lecture): readonly HomeItem[] {
  const base = { platform: 'video' as const, meta: p.name, tone: 'wait' as const, href: href('video', p.id) };
  const out: HomeItem[] = [];
  if (topicsWaiting(l)) {
    out.push({
      ...base,
      key: `t${p.id}`,
      title: `주제 ${l.episodes.length}편을 확인하세요`,
      label: '주제 승인',
      at: l.episodes[0]!.createdAt,
    });
  }
  for (const e of l.episodes) {
    const title = isSingle(e) ? e.title : `${e.number}편: ${e.title}`;
    if (e.status === 'WRITTEN' && (l.settings.approveScripts || needsLook(e.check))) {
      out.push({
        ...base,
        key: `w${e.id}`,
        title,
        label: needsLook(e.check) ? '검증 결과 확인' : isSingle(e) ? '화면 구성 승인' : '대본 승인',
        at: e.createdAt,
      });
    } else if (e.status === 'UPLOADED' && e.youtube?.privacy === 'private' && !isScheduled(e)) {
      out.push({ ...base, key: `u${e.id}`, title, label: '보고 공개', at: e.createdAt });
    }
  }
  return out;
}

export async function loadVideoHome(get: Get): Promise<HomeView> {
  const [projects, jobs] = await Promise.all([
    get<readonly VideoProject[]>('/api/projects'),
    get<readonly VideoJob[]>('/api/jobs?limit=30'),
  ]);
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const todo: HomeItem[] = [];
  for (const p of projects) {
    if (p.reviewPending || p.openQuestions > 0) {
      todo.push({
        platform: 'video',
        key: `r${p.id}`,
        title: p.name,
        meta: p.openQuestions > 0 ? `답할 질문 ${p.openQuestions}개` : '새 버전이 나왔습니다',
        label: p.reviewPending ? '버전 승인' : '질문',
        tone: 'wait',
        href: href('video', p.id),
        at: p.createdAt,
      });
    }
  }
  for (const p of projects.filter(productionWaiting)) {
    todo.push({
      platform: 'video',
      key: `m${p.id}`,
      title: p.name,
      meta: '대본을 승인했습니다',
      label: '제작 방식 선택',
      tone: 'wait',
      href: href('video', p.id, 'lecture'),
      at: p.createdAt,
    });
  }
  const lectures = projects.filter((p) => p.category === 'LECTURE' || (p.lecture?.episodes ?? 0) > 0).sort((a, b) => b.id - a.id);
  const read = await Promise.all(
    lectures.slice(0, 6).map(async (p) => {
      const l = await get<Lecture>(`/api/projects/${p.id}/lecture`).catch(() => null);
      return l === null ? [] : lectureTodo(p, l);
    }),
  );
  todo.push(...read.flat());
  const item = (j: VideoJob): HomeItem => ({
    platform: 'video',
    key: `j${j.id}`,
    title: clip(j.title, 80) || videoJobKind(j.kind),
    meta: `${videoJobKind(j.kind)}, ${names.get(j.projectId) ?? '영상'}`,
    ...jobStatus(j.status),
    // 채팅의 답은 채팅에서 본다
    href: j.kind === 'CHAT' ? href('video', j.projectId, 'chat') : href('video', 'job', j.id),
    at: j.finishedAt ?? j.createdAt,
  });
  return { todo, live: jobs.filter((j) => isLive(j.status)).map(item), recent: jobs.filter((j) => !isLive(j.status)).map(item) };
}
