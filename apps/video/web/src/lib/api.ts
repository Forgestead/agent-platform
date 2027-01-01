import type { ChatTurn } from '@api/chat.ts';
import type {
  ChannelUploads,
  ChannelVideo,
  EpisodeView,
  GoogleSettingsPatch,
  GoogleSettingsView,
  LectureSettings,
  Privacy,
  RemovedVideo,
  VideoStats,
  YouTubeStatus,
} from '@api/lecture.ts';
import type { LookName, MusicName } from '@api/looks.ts';
import type {
  ActionResult,
  MaintainOverview,
  MaintainStatus,
  MaintainSubmitBody,
  MaintainThread,
  MaintainTurnView,
} from '@api/maintain.ts';
import { PLATFORMS_PATH } from '@api/peers.ts';
import type { PerformanceView } from '@api/performance.ts';
import type { GroupView, LectureView } from '@api/playlist.ts';
import type { KitPart, PublishKitPatch, ThumbnailDesign } from '@api/publish-kit.ts';
import type { ProjectRoute } from '@api/screens.ts';
import type { ShortPatch } from '@api/short.ts';
import type { FeedbackComment, Production, ProjectSettings, StageName } from '@api/stage-data.ts';
import type { TopicView } from '@api/topic.ts';
import type { TtsUsagePatch, TtsUsageView } from '@api/tts.ts';
import type {
  AssetView,
  AutoLimits,
  AutoLimitsView,
  BriefView,
  JobDetail,
  JobView,
  ProjectDetail,
  ProjectSummary,
  QuestionView,
  StageView,
  SystemStatus,
  UploadResult,
} from '@api/types.ts';
import type { VoicesView } from '@api/voices.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import type { EditPayload } from './script-edit.ts';

/** 서버가 `{ ok: false, result }` 로 답한 실패. 글은 그대로 화면에 보인다. 인자 순서는 dev, research 와 같다. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** 실패 응답의 본문 전체(올리기 거부 목록 등). */
    readonly body: unknown = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const init: RequestInit = { method, headers: {}, ...(signal === undefined ? {} : { signal }) };
  if (body instanceof Blob) {
    // 파일을 그대로 보낸다(썸네일, 완성 영상의 조각). 형식은 파일의 종류로
    init.body = body;
    init.headers = { 'Content-Type': body.type === '' ? 'application/octet-stream' : body.type };
  } else if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json' };
  }
  let res: Response;
  try {
    res = await fetch(appUrl(path), init);
  } catch {
    throw new ApiError(0, '서버에 연결하지 못했습니다. Video Agent가 실행 중인지 확인하세요.');
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const message = (data as { result?: unknown } | null)?.result;
    throw new ApiError(res.status, typeof message === 'string' ? message : `요청이 실패했습니다(${res.status}).`, data);
  }
  return data as T;
}

/** 올리기: 모두 거부(400)여도 거부 이유 목록을 돌려준다. */
async function upload(path: string, files: readonly File[]): Promise<UploadResult> {
  const form = new FormData();
  for (const f of files) {
    form.append('file', f, f.name);
  }
  try {
    return await call<UploadResult>('POST', path, form);
  } catch (e) {
    const rejected = e instanceof ApiError ? (e.body as Partial<UploadResult> | null)?.rejected : undefined;
    if (rejected !== undefined) {
      return { added: [], rejected };
    }
    throw e;
  }
}

const stagePath = (projectId: number, stage: StageName) => `/api/projects/${projectId}/stages/${stage.toLowerCase()}`;

/** 내보내기 형식: 장면표(csv, 장면만), 낭독 글(txt, 대본만), 단계 문서(md). */
export type ExportFormat = 'csv' | 'txt' | 'md';

/** 판 하나를 내보내는 주소(서버가 첨부로 내려 준다). */
export function exportUrl(projectId: number, stage: StageName, versionId: number, format: ExportFormat): string {
  return `${stagePath(projectId, stage)}/versions/${versionId}/export?format=${format}`;
}

/** 글 응답을 읽는다(내보내기를 화면에서 볼 때). 실패 응답은 JSON 의 이유 글로 던진다. */
async function text(path: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(appUrl(path));
  } catch {
    throw new ApiError(0, '서버에 연결하지 못했습니다. Video Agent가 실행 중인지 확인하세요.');
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { result?: unknown } | null;
    throw new ApiError(res.status, typeof data?.result === 'string' ? data.result : `요청이 실패했습니다(${res.status}).`, data);
  }
  return res.text();
}

async function sample(body: { readonly voice: string | null; readonly speechRate: number | null }): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(appUrl('/api/voices/sample'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, '서버에 연결하지 못했습니다. Video Agent가 실행 중인지 확인하세요.');
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { result?: unknown } | null;
    throw new ApiError(res.status, typeof data?.result === 'string' ? data.result : `요청이 실패했습니다(${res.status}).`, data);
  }
  return res.blob();
}

/** 완성 파일을 넣을 영상: 있는 영상, 대본으로 만드는 영상(null), 새로 더할 영상. */
export type OwnTarget = number | null | 'new';

/** 유튜브의 재생목록 이름까지 바꾸지 못했으면 그 이유. */
interface Renamed {
  readonly playlistError: string | null;
}

/** 유튜브의 영상 하나: 이 플랫폼에서 올렸으면 영상 번호(id), 유튜브에서 직접 올렸으면 유튜브 영상 id. */
export type VideoRef = number | string;

const videoPath = (video: VideoRef) =>
  typeof video === 'number' ? `/api/episodes/${video}` : `/api/channel/videos/${encodeURIComponent(video)}`;

/** 분류, 목표 길이 말고 프로젝트에 정하는 것. */
interface ProjectExtras {
  readonly speechRate?: number | null;
  readonly voice?: string | null;
  /** 주지 않고 만들면 덜 쓴 것으로 정한다. */
  readonly look?: LookName;
  readonly music?: MusicName;
  readonly tags?: readonly string[];
  /** 이 주제 후보로 만든다(만들 때만). */
  readonly topicId?: number;
}

export const api = {
  status: () => call<SystemStatus>('GET', '/api/system/status'),
  /** 위 막대 「플랫폼 전환」 메뉴의 목록. 모양은 받는 쪽이 확인한다(`isPlatformsResponse`). */
  platforms: () => call<unknown>('GET', PLATFORMS_PATH),

  /** 재시작 요청. 할 수 없으면 `ok: false` 와 이유가 온다(감시자 없음, 도는 작업). */
  restart: () => call<ActionResult>('POST', '/api/system/restart'),
  /** 「플랫폼 관리」 창. 활동은 실시간 이벤트(`maintain`)로 온다. */
  maintain: {
    info: () => call<MaintainOverview>('GET', '/api/maintain'),
    status: () => call<MaintainStatus>('GET', '/api/maintain/status'),
    thread: (id: number) => call<MaintainThread>('GET', `/api/maintain/threads/${id}`),
    submit: (body: MaintainSubmitBody) => call<MaintainTurnView>('POST', '/api/maintain', body),
    abort: (id: number) => call<ActionResult>('POST', `/api/maintain/${id}/abort`),
    push: () => call<ActionResult>('POST', '/api/maintain/push'),
  },

  /** 고를 수 있는 AI 목소리의 상태와 샘플(WAV). */
  voices: () => call<VoicesView>('GET', '/api/voices'),
  musicSampleUrl: (name: MusicName) => `/api/music/${name}/sample`,
  voiceSample: (voice: string | null, speechRate: number | null) => sample({ voice, speechRate }),

  projects: () => call<ProjectSummary[]>('GET', '/api/projects'),
  project: (id: number) => call<ProjectDetail>('GET', `/api/projects/${id}`),
  createProject: (name: string, settings: ProjectSettings & ProjectExtras) =>
    call<ProjectDetail>('POST', '/api/projects', { name, ...settings }),
  /** 준 칸만 고친다. 분류, 목표 길이, 말하기 속도는 null 로 지운다. 단계 작업이 도는 중이면 409. */
  updateProject: (id: number, patch: Partial<ProjectSettings> & ProjectExtras & { readonly name?: string }) =>
    call<ProjectDetail>('PATCH', `/api/projects/${id}`, patch),
  /** 제작 방식 고르기. 대본을 이미 승인했으면 이어 넣은 작업이 온다. */
  setProduction: (id: number, production: Production) =>
    call<{ job: JobView | null }>('PUT', `/api/projects/${id}/production`, { production }),
  /** 업로드하지 않고 마치기(true), 다시 열기(false). */
  setClosed: (id: number, closed: boolean) => call<{ ok: true }>('PUT', `/api/projects/${id}/closed`, { closed }),
  /** `videos` 면 업로드한 영상도 유튜브에서 삭제한다. `hidden` 은 유튜브가 삭제를 거절해 비공개로 바꾼 영상의 수. */
  deleteProject: (id: number, videos: boolean) =>
    call<{ ok: true; hidden: number }>('DELETE', `/api/projects/${id}${videos ? '?youtube=1' : ''}`),

  // 주제 후보
  topics: () => call<TopicView[]>('GET', '/api/topics'),
  addTopic: (title: string, note: string) => call<TopicView>('POST', '/api/topics', { title, note }),
  suggestTopics: (hint: string) => call<JobView>('POST', '/api/topics/suggest', { hint }),
  updateTopic: (id: number, title: string, note: string) => call<TopicView>('PUT', `/api/topics/${id}`, { title, note }),
  deleteTopic: (id: number) => call<{ ok: true }>('DELETE', `/api/topics/${id}`),

  // 완성 파일(조각으로 나눠 보낸다, `own-video.ts`)
  startOwnVideo: (id: number, episodeId: OwnTarget, name: string, size: number) =>
    call<{ uploadId: string; chunkBytes: number }>('POST', `/api/projects/${id}/own-video`, { episodeId, name, size }),
  sendOwnVideo: (uploadId: string, offset: number, bytes: Blob, signal: AbortSignal) =>
    call<{ received: number }>('PUT', `/api/own-videos/${uploadId}?offset=${offset}`, bytes, signal),
  finishOwnVideo: (uploadId: string) => call<EpisodeView>('POST', `/api/own-videos/${uploadId}/finish`),
  cancelOwnVideo: (uploadId: string) => call<{ ok: true }>('DELETE', `/api/own-videos/${uploadId}`),

  /** `groupId` 를 주면 그 묶음의 자료가 된다. */
  uploadMaterials: (id: number, files: readonly File[], groupId: number | null = null) =>
    upload(`/api/projects/${id}/materials${groupId === null ? '' : `?group=${groupId}`}`, files),
  uploadBriefs: (id: number, files: readonly File[], groupId: number | null = null) =>
    upload(`/api/projects/${id}/briefs${groupId === null ? '' : `?group=${groupId}`}`, files),
  writeBrief: (id: number, name: string, text: string) => call<BriefView>('POST', `/api/projects/${id}/briefs/text`, { name, text }),
  brief: (assetId: number) => call<BriefView>('GET', `/api/assets/${assetId}`),
  updateBrief: (assetId: number, text: string) => call<BriefView>('PUT', `/api/assets/${assetId}/text`, { text }),
  /** 자료·설명의 코멘트(빈 글이면 지운다). */
  setComment: (assetId: number, comment: string) => call<AssetView>('PUT', `/api/assets/${assetId}/comment`, { comment }),
  retryAsset: (assetId: number) => call<AssetView>('POST', `/api/assets/${assetId}/retry`),
  deleteAsset: (assetId: number) => call<{ ok: true }>('DELETE', `/api/assets/${assetId}`),

  stage: (id: number, stage: StageName) => call<StageView>('GET', stagePath(id, stage)),
  run: (id: number, stage: StageName) => call<JobView>('POST', `${stagePath(id, stage)}/run`),
  approve: (id: number, stage: StageName, versionId: number) =>
    call<{ versionId: number; next: JobView | null }>('POST', `${stagePath(id, stage)}/versions/${versionId}/approve`),
  feedback: (id: number, stage: StageName, versionId: number, text: string, comments: readonly FeedbackComment[]) =>
    call<JobView>('POST', `${stagePath(id, stage)}/versions/${versionId}/feedback`, { text, comments }),
  /** 대본 직접 고치기: 구성마다 내레이션, 화면 글, 초를 고친 새 판(검토 대기)을 만든다. */
  editScript: (id: number, versionId: number, sections: readonly EditPayload[]) =>
    call<{ versionId: number; version: number }>('POST', `${stagePath(id, 'SCRIPT')}/versions/${versionId}/edit`, { sections }),
  /** 내보내는 글을 그대로 읽는다(단계 문서를 앱 안에서 볼 때). */
  exportText: (id: number, stage: StageName, versionId: number, format: ExportFormat) => text(exportUrl(id, stage, versionId, format)),
  /** 대본의 내용 검증 시작. */
  checkScript: (id: number, versionId: number) => call<JobView>('POST', `${stagePath(id, 'SCRIPT')}/versions/${versionId}/check`),
  /** 고른 지적(차례 번호)을 쓰던 피드백과 함께 보내 대본을 다시 만든다. */
  fixScript: (id: number, versionId: number, findings: readonly number[], text: string, comments: readonly FeedbackComment[]) =>
    call<JobView>('POST', `${stagePath(id, 'SCRIPT')}/versions/${versionId}/fix`, { findings, text, comments }),
  answer: (id: number, questionId: number, answer: string) =>
    call<QuestionView>('POST', `/api/projects/${id}/questions/${questionId}/answer`, { answer }),

  jobs: (query: { projectId?: number; active?: boolean; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (query.projectId !== undefined) {
      q.set('projectId', String(query.projectId));
    }
    if (query.active === true) {
      q.set('active', '1');
    }
    if (query.limit !== undefined) {
      q.set('limit', String(query.limit));
    }
    return call<JobView[]>('GET', `/api/jobs?${q}`);
  },
  job: (id: number) => call<JobDetail>('GET', `/api/jobs/${id}`),
  abortJob: (id: number) => call<{ ok: true; aborted: boolean }>('POST', `/api/jobs/${id}/abort`),

  // 채팅(답을 멈추는 것은 abortJob)
  chat: (id: number) => call<ChatTurn[]>('GET', `/api/projects/${id}/chat`),
  sendChat: (id: number, message: string, at: { readonly screen: ProjectRoute['screen']; readonly episodeId: number | null }) =>
    call<ChatTurn>('POST', `/api/projects/${id}/chat`, { message, ...at }),
  resetChat: (id: number) => call<{ ok: true }>('POST', `/api/projects/${id}/chat/reset`),
  /** 「작업이 끝나면 이어서」를 그만둔다. */
  cancelChatWait: (id: number, jobId: number) => call<{ ok: true }>('POST', `/api/projects/${id}/chat/${jobId}/cancel-wait`),

  // 재생목록: 묶음과 영상
  lecture: (id: number) => call<LectureView>('GET', `/api/projects/${id}/lecture`),
  lectureSettings: (id: number, patch: Partial<LectureSettings>) =>
    call<LectureSettings & Renamed>('PUT', `/api/projects/${id}/lecture/settings`, patch),
  suggestNames: (id: number) => call<JobView>('POST', `/api/projects/${id}/playlist/names`),
  namePlaylist: (id: number, name: string) => call<Renamed>('PUT', `/api/projects/${id}/playlist/name`, { name }),
  createGroup: (id: number, name: string, assetIds: readonly number[]) =>
    call<GroupView>('POST', `/api/projects/${id}/groups`, { name, assetIds }),
  renameGroup: (groupId: number, name: string) => call<GroupView>('PATCH', `/api/groups/${groupId}`, { name }),
  deleteGroup: (groupId: number) => call<{ ok: true }>('DELETE', `/api/groups/${groupId}`),
  /** 묶음의 자료를 영상으로 나눈다. `assetIds` 를 주면 앞의 영상은 두고 그 자료의 영상만 더한다. */
  splitGroup: (groupId: number, body: { readonly assetIds?: readonly number[]; readonly existing?: readonly number[] } = {}) =>
    call<JobView>('POST', `/api/groups/${groupId}/split`, body),
  pickVideos: (groupId: number, episodeIds: readonly number[]) => call<JobView[]>('POST', `/api/groups/${groupId}/pick`, { episodeIds }),
  addVideo: (id: number, topic: string) => call<EpisodeView>('POST', `/api/projects/${id}/episodes`, { topic }),
  deleteVideo: (episodeId: number) => call<{ ok: true }>('DELETE', `/api/episodes/${episodeId}`),
  writeEpisode: (episodeId: number) => call<JobView>('POST', `/api/episodes/${episodeId}/write`),
  setExperience: (episodeId: number, text: string) => call<EpisodeView>('PUT', `/api/episodes/${episodeId}/experience`, { text }),
  checkEpisode: (episodeId: number) => call<JobView>('POST', `/api/episodes/${episodeId}/check`),
  /** 내용 검증의 지적(차례 번호)을 반영해 대본과 화면을 다시 쓴다. */
  fixEpisode: (episodeId: number, findings: readonly number[]) => call<JobView>('POST', `/api/episodes/${episodeId}/fix`, { findings }),
  reviewEpisode: (episodeId: number) => call<JobView>('POST', `/api/episodes/${episodeId}/review`),
  /** 영상 검증의 지적(차례 번호)을 반영해 화면을 고치고 영상을 다시 만든다. */
  fixReview: (episodeId: number, findings: readonly number[]) =>
    call<JobView>('POST', `/api/episodes/${episodeId}/review/fix`, { findings }),
  acceptReview: (episodeId: number) => call<EpisodeView>('POST', `/api/episodes/${episodeId}/review/accept`),
  /** 공개 준비의 후보를 만든다. `part` 만 다시 만들면 나머지는 그대로다. */
  makeKit: (episodeId: number, part: KitPart) => call<JobView>('POST', `/api/episodes/${episodeId}/kit`, { part }),
  patchKit: (episodeId: number, patch: PublishKitPatch) => call<EpisodeView>('PUT', `/api/episodes/${episodeId}/kit`, patch),
  redrawThumbnail: (episodeId: number, index: number, design: ThumbnailDesign) =>
    call<EpisodeView>('PUT', `/api/episodes/${episodeId}/kit/thumbnails/${index}`, design),
  setKitImage: (episodeId: number, image: File) => call<EpisodeView>('PUT', `/api/episodes/${episodeId}/kit/image`, image),
  makeShort: (episodeId: number) => call<JobView>('POST', `/api/episodes/${episodeId}/short`),
  patchShort: (episodeId: number, patch: ShortPatch) => call<EpisodeView>('PUT', `/api/episodes/${episodeId}/short`, patch),
  /** 말만 고쳐 다시 만든다. */
  rewordShort: (episodeId: number, says: readonly string[]) => call<JobView>('PUT', `/api/episodes/${episodeId}/short/says`, { says }),
  /** 본편을 업로드한 뒤 쇼츠만 업로드한다. */
  uploadShort: (episodeId: number) => call<JobView>('POST', `/api/episodes/${episodeId}/short/upload`),
  /** 유튜브가 거절한 썸네일을 다시 넣는다. */
  applyThumbnail: (episodeId: number) => call<{ error: string | null }>('POST', `/api/episodes/${episodeId}/thumbnail/apply`),
  renderEpisode: (episodeId: number) => call<JobView>('POST', `/api/episodes/${episodeId}/render`),
  uploadEpisode: (episodeId: number) => call<JobView>('POST', `/api/episodes/${episodeId}/upload`),
  setPrivacy: (video: VideoRef, privacy: Privacy) => call<unknown>('PUT', `${videoPath(video)}/privacy`, { privacy }),
  /** 유튜브에서 삭제한다. 이미 없으면 기록만 삭제한다. */
  removeVideo: (video: VideoRef) => call<RemovedVideo>('DELETE', `${videoPath(video)}/youtube`),
  /** 공개할 시각을 예약한다. null 이면 취소. */
  schedulePublish: (video: VideoRef, publishAt: number | null) => call<unknown>('PUT', `${videoPath(video)}/schedule`, { publishAt }),
  performance: (video: VideoRef) => call<PerformanceView>('GET', `${videoPath(video)}/performance`),
  youtubeText: (video: VideoRef) => call<{ title: string; description: string }>('GET', `${videoPath(video)}/youtube-text`),
  setYouTubeText: (video: VideoRef, title: string, description: string) =>
    call<{ title: string; description: string }>('PUT', `${videoPath(video)}/youtube-text`, { title, description }),
  setThumbnail: (video: VideoRef, image: File) => call<{ error: string | null }>('PUT', `${videoPath(video)}/thumbnail`, image),
  youtubeStats: (id: number) => call<VideoStats[]>('GET', `/api/projects/${id}/youtube/stats`),

  // 채널: 이 플랫폼에서 업로드한 영상과, 유튜브에서 직접 올린 영상
  channel: () => call<ChannelVideo[]>('GET', '/api/channel'),
  channelStats: () => call<VideoStats[]>('GET', '/api/channel/stats'),
  channelUploads: () => call<ChannelUploads>('GET', '/api/channel/uploads'),

  // 설정 화면: Google 값(비밀 값은 돌려받지 않는다)
  googleSettings: () => call<GoogleSettingsView>('GET', '/api/settings/google'),
  updateGoogleSettings: (patch: GoogleSettingsPatch) => call<GoogleSettingsView>('PUT', '/api/settings/google', patch),
  ttsUsage: () => call<TtsUsageView>('GET', '/api/settings/tts'),
  saveTtsUsage: (patch: TtsUsagePatch) => call<TtsUsageView>('PUT', '/api/settings/tts', patch),
  autoLimits: () => call<AutoLimitsView>('GET', '/api/settings/auto'),
  saveAutoLimits: (limits: AutoLimits) => call<AutoLimitsView>('PUT', '/api/settings/auto', limits),
  testTts: () => call<{ ok: true; voice: string; seconds: number }>('POST', '/api/settings/google/test-tts'),

  // 유튜브 연결
  youtube: () => call<YouTubeStatus>('GET', '/api/youtube'),
  connectYouTube: () => call<{ url: string }>('POST', '/api/youtube/connect'),
  disconnectYouTube: () => call<YouTubeStatus>('DELETE', '/api/youtube'),
};

/** 프로젝트 폴더의 파일 주소(자료 열기, PPTX 뽑은 글, 단계 문서). */
export function fileUrl(projectId: number, path: string, download = false): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `/api/projects/${projectId}/files/${encoded}${download ? '?download=1' : ''}`;
}
