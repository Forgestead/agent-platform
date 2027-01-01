import type { CheckView } from './check.ts';
import type { PublishKitView } from './publish-kit.ts';
import type { ReviewView } from './review.ts';
import type { VideoStep } from './screens.ts';
import type { ShortView } from './short.ts';
import type { StoryView } from './story.ts';
import type { EpisodeVisual } from './visual.ts';

/**
 * 강의 영상(설계 `docs/specs/2026-12-21-lecture-video.md`). 강의 프로젝트(분류 `LECTURE`)의 정리 노트를 주제별 편으로
 * 나누고, 편마다 화면 설계를 만들어 렌더링한다. 화면도 이 타입을 읽으므로 같은 폴더의 파일만 가져온다.
 */

/**
 * 편의 상태.
 * - `PLANNED`: 주제만 정했다(화면 설계 전).
 * - `WRITING`: 화면 설계 작업이 줄에 있거나 돈다.
 * - `WRITTEN`: 화면 설계가 있다(대본 승인을 켜면 승인을 기다린다).
 * - `CHECKING`: 영상을 만들기 전에 내용을 검증한다. 끝나면 `WRITTEN` 으로 돌아가 다음으로 간다.
 * - `REVIEWING`: 영상을 찍기 전에 정지 화면과 소리를 검증한다.
 * - `RENDERING`: 렌더 작업이 줄에 있거나 돈다.
 * - `RENDERED`: 영상이 나왔다.
 * - `PREPARING`: 공개 준비 작업(썸네일, 제목, 설명 후보)이 줄에 있거나 돈다. 끝나면 `RENDERED` 로 돌아간다.
 * - `UPLOADING`: 유튜브 올리기 작업이 줄에 있거나 돈다.
 * - `UPLOADED`: 유튜브에 올렸다(공개 여부는 `youtube.privacy`).
 * - `FAILED`: 마지막 작업이 실패했다(`error`).
 */
export const EPISODE_STATUSES = [
  'PLANNED',
  'WRITING',
  'WRITTEN',
  'CHECKING',
  'REVIEWING',
  'RENDERING',
  'RENDERED',
  'PREPARING',
  'UPLOADING',
  'UPLOADED',
  'FAILED',
] as const;
export type EpisodeStatus = (typeof EPISODE_STATUSES)[number];

export const EPISODE_STATUS_LABELS: Readonly<Record<EpisodeStatus, string>> = {
  PLANNED: '주제 확정',
  WRITING: '대본 작성 중',
  WRITTEN: '대본 완료',
  CHECKING: '내용 검증 중',
  REVIEWING: '영상 검증 중',
  RENDERING: '영상 생성 중',
  RENDERED: '영상 완료',
  PREPARING: '공개 준비 중',
  UPLOADING: '업로드 중',
  UPLOADED: '업로드 완료',
  FAILED: '실패',
};
/** `UPLOADING` 인데 업로드 작업이 아직 줄에서 기다릴 때(`uploadWaiting`). */
export const UPLOAD_WAITING_LABEL = '업로드 대기 중';

/** 작업이 줄에 있거나 도는 상태. */
export const EPISODE_BUSY: ReadonlySet<EpisodeStatus> = new Set([
  'WRITING',
  'CHECKING',
  'REVIEWING',
  'RENDERING',
  'PREPARING',
  'UPLOADING',
]);

/** 편의 바탕: 주제 나누기로 나눈 노트(`NOTES`)나 승인한 대본(`SCRIPT`, 프로젝트에 하나). */
export const EPISODE_SOURCES = ['NOTES', 'SCRIPT'] as const;
export type EpisodeSource = (typeof EPISODE_SOURCES)[number];

/** 주제 나누기 결과의 한 편. */
export interface EpisodeTopic {
  readonly title: string;
  /** 이 편에서 시청자가 알게 될 것(1~2문장). */
  readonly goal: string;
  /** 다룰 노트의 절 제목(노트에 있는 글 그대로). */
  readonly covers: readonly string[];
  /** 목표 길이(초). */
  readonly targetSec: number;
}

/** 강의 프로젝트의 자동 진행 설정. 둘 다 끄면 노트에서 영상까지 멈추지 않고 간다. */
export interface LectureSettings {
  /** 주제 나누기 뒤 사람이 승인해야 편 작업을 시작한다. */
  readonly approveTopics: boolean;
  /** 편의 화면 설계 뒤 사람이 승인해야 렌더링한다. */
  readonly approveScripts: boolean;
  /** 에이전트가 대본을 쓰면 다른 에이전트가 노트, 자료와 대조한다(대본 단계와 편 모두). */
  readonly checkContent: boolean;
  /** 영상을 찍기 전에 다른 에이전트가 장면마다 정지 화면을 본다. */
  readonly checkVideo: boolean;
  /** 영상이 나오면 유튜브에 비공개로 올린다(유튜브를 연결했을 때만). */
  readonly autoUpload: boolean;
  /** 공개 준비를 사람이 확인한 뒤 업로드한다. 끄면 첫 후보로 바로 업로드한다(`autoUpload` 가 켜져 있을 때). */
  readonly approvePublish: boolean;
  /** 공개 준비 뒤에 쇼츠도 만든다(3D 장면이 있는 영상만). */
  readonly makeShorts: boolean;
  /** 유튜브 재생목록 이름. null 이면 프로젝트 이름. */
  readonly course: string | null;
}

/** 유튜브 공개 범위. 올릴 때는 늘 `private` 이고, 사람이 확인한 뒤 `public` 으로 바꾼다. */
export const PRIVACIES = ['private', 'unlisted', 'public'] as const;
export type Privacy = (typeof PRIVACIES)[number];

export const PRIVACY_LABELS: Readonly<Record<Privacy, string>> = {
  private: '비공개',
  unlisted: '일부 공개',
  public: '공개',
};

/** 유튜브에 올린 편. */
export interface EpisodeYouTube {
  readonly videoId: string;
  readonly url: string;
  readonly privacy: Privacy;
  readonly uploadedAt: number;
  /** 예약한 공개 시각. 예약하지 않았으면 null. */
  readonly publishAt: number | null;
  /** 공개를 예약할 수 있다(비공개이고 한 번도 공개하지 않았다). */
  readonly schedulable: boolean;
  /** 썸네일을 넣지 못한 이유(채널 인증 전 등). 넣었으면 null. */
  readonly thumbnailError: string | null;
  /** 함께 업로드한 쇼츠. 없으면 null. */
  readonly shortUrl: string | null;
  /** 쇼츠를 업로드하지 못했거나 공개 범위를 맞추지 못한 이유. */
  readonly shortError: string | null;
}

export interface EpisodeView extends EpisodeTopic {
  readonly id: number;
  readonly projectId: number;
  /** 이 영상을 나눈 묶음. 자료 없이 더한 영상이면 null. */
  readonly groupId: number | null;
  /** 재생목록에서 몇째인가(1부터). 시청자에게는 보이지 않는다. */
  readonly number: number;
  readonly source: EpisodeSource;
  /** 사람이 만든 완성 파일을 넣은 편(AI 가 만든 영상이 아니다). */
  readonly ownVideo: boolean;
  /** 바탕으로 쓴 대본의 버전. 대본으로 만든 편이 아니면 null. */
  readonly scriptVersion: number | null;
  readonly status: EpisodeStatus;
  /** 업로드 작업이 아직 시작하지 않고 줄에서 기다린다(`UPLOADING` 일 때만 참이 된다). */
  readonly uploadWaiting: boolean;
  /** 마지막 작업이 실패한 단계. 실패하지 않았으면 null. */
  readonly failedStep: VideoStep | null;
  /** 사람이 직접 적은 주제. 자료에서 나눈 영상이면 null. */
  readonly note: string | null;
  readonly error: string | null;
  /** 대본보다 먼저 짠 이야기. 짜기 전이거나 대본으로 만든 편이면 null. */
  readonly story: StoryView | null;
  /** 사람이 적은 자기 경험. 다음에 대본을 쓸 때 쓴다. */
  readonly experience: string | null;
  readonly visual: EpisodeVisual | null;
  /** 지금 대본의 내용 검증. 검증하지 않았거나 완성 파일을 넣은 편이면 null. */
  readonly check: CheckView | null;
  /** 지금 화면의 영상 검증. 검증하지 않았거나 완성 파일을 넣은 편이면 null. */
  readonly review: ReviewView | null;
  /** 내레이션 글자 수(공백 제외)와 어림 길이(초). 화면 설계가 없으면 0. */
  readonly narrationChars: number;
  /** 렌더링한 영상의 길이(초). 없으면 null. */
  readonly videoSec: number | null;
  /** 영상 파일 주소(프로젝트 파일 주소). 없으면 null. */
  readonly videoUrl: string | null;
  /** 영상의 첫 그림(프로젝트 파일 주소). 영상이 없으면 null. */
  readonly posterUrl: string | null;
  /** 공개 준비(썸네일, 제목, 설명, 태그). 만들기 전이면 null. */
  readonly kit: PublishKitView | null;
  /** 쇼츠. 만들기 전이면 null. */
  readonly short: ShortView | null;
  /** 쇼츠를 만들 수 있다(만든 영상에 3D 장면이 있다). */
  readonly canShort: boolean;
  /** 유튜브에 올렸으면 그 정보. */
  readonly youtube: EpisodeYouTube | null;
  readonly createdAt: number;
}

/** 자료를 한 번 넣어 나누는 영상의 수. */
export const EPISODES_MAX = 12;
/** 편 목표 길이의 범위(초). 짧고 빠른 영상이 기본이다(5분 안팎). */
export const EPISODE_MIN_SEC = 120;
export const EPISODE_MAX_SEC = 900;

/** 유튜브 연결 상태(화면의 연결 카드). */
export interface YouTubeStatus {
  /** `.env` 에 OAuth 클라이언트가 있다. */
  readonly configured: boolean;
  readonly connected: boolean;
  /** 쓰던 연결을 Google 이 끊었다(만료, 권한 취소). 직접 끊은 것은 아니다. 다시 연결하면 풀린다. */
  readonly lost: boolean;
  readonly channelId: string | null;
  readonly channelTitle: string | null;
}

/** 유튜브 영상 하나의 통계. 분석(시청 시간)은 하루 이틀 늦게 잡히고, 못 읽으면 null. */
export interface VideoNumbers {
  readonly views: number;
  readonly likes: number;
  readonly watchMinutes: number | null;
  readonly avgViewSec: number | null;
  /** 평균 시청 비율(%): 한 번 볼 때 영상의 얼마를 보나. */
  readonly avgViewPct: number | null;
}

/** 이 플랫폼에서 올린 영상의 통계. */
export interface VideoStats extends VideoNumbers {
  readonly episodeId: number;
  readonly videoId: string;
  /** 유튜브의 지금 제목. 못 읽으면 null. */
  readonly title: string | null;
  /** 유튜브에 그 영상이 있는가(사람이 유튜브에서 삭제했으면 false). */
  readonly found: boolean;
}

/** 「채널」 화면의 영상 하나: 이 플랫폼에서 유튜브에 업로드한 편. */
export interface ChannelVideo {
  readonly episodeId: number;
  readonly projectId: number;
  readonly projectName: string;
  readonly title: string;
  readonly videoSec: number | null;
  /** 썸네일 바탕 그림(프로젝트 파일 주소). 다시 만드는 중이면 null. */
  readonly posterUrl: string | null;
  /** 재생목록 이름. */
  readonly course: string;
  readonly playlistUrl: string | null;
  readonly youtube: EpisodeYouTube;
}

/** 보통 영상과 다른 상태: 라이브 중, 라이브나 프리미어 예정, 유튜브가 처리 중, 처리 실패, 유튜브가 거부함. */
export type DirectVideoState = 'live' | 'upcoming' | 'processing' | 'failed' | 'rejected';

/** 「채널」 화면의 영상 하나: 이 플랫폼을 거치지 않고 유튜브에 올린 것. 기록하지 않고 볼 때마다 유튜브에서 읽는다. */
export interface DirectVideo {
  readonly title: string;
  readonly videoSec: number | null;
  /** 유튜브의 썸네일 주소. */
  readonly thumbnailUrl: string | null;
  readonly state: DirectVideoState | null;
  /** `uploadedAt` 은 공개한 때(공개한 적이 없으면 올린 때)다. */
  readonly youtube: EpisodeYouTube;
  readonly stats: VideoNumbers;
}

/** 연결한 유튜브 계정에서 읽은 것. */
export interface ChannelUploads {
  /** 구독자 수. 채널이 숨겼으면 null. */
  readonly subscribers: number | null;
  /** 새것부터. 이 플랫폼에서 올린 영상은 뺀다(`ChannelVideo` 로 따로 준다). */
  readonly videos: readonly DirectVideo[];
}

/**
 * 유튜브에서 영상을 내린 결과: 삭제함, 이미 유튜브에 없어 기록만 삭제함, 삭제가 거절돼 비공개로 바꿈(기록은 남아 다시 삭제할 수 있다).
 */
export type RemoveOutcome = 'DELETED' | 'GONE' | 'HIDDEN';

export interface RemovedVideo {
  readonly outcome: RemoveOutcome;
  /** `HIDDEN` 이면 유튜브가 삭제를 거절한 이유. */
  readonly reason: string | null;
}

/** 공개 예약은 지금부터 이만큼 뒤부터 받는다. 지난 시각을 보내면 유튜브가 바로 공개한다. */
export const SCHEDULE_MIN_AHEAD_MS = 5 * 60_000;

/** 유튜브 제목, 설명의 한계(YouTube Data API). */
export const YT_TITLE_MAX = 100;
export const YT_DESCRIPTION_MAX_BYTES = 5000;
/** 유튜브 썸네일 한계(2MB). */
export const THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;

/** 설정 값이 어디서 왔나: 화면에서 넣음, `.env`, 없음. */
export type SettingSource = 'screen' | 'env' | null;

/** Google 설정(목소리 키, 유튜브 OAuth 클라이언트). 비밀 값은 싣지 않고 출처만 알린다. */
export interface GoogleSettingsView {
  readonly ttsKey: SettingSource;
  /** 클라이언트 ID 는 비밀이 아니라 그대로 보인다. */
  readonly clientId: string | null;
  readonly clientIdSource: SettingSource;
  readonly clientSecret: SettingSource;
}

/** 바꿀 칸만. 빈 글이나 null 은 화면에서 넣은 값을 지운다. */
export interface GoogleSettingsPatch {
  readonly ttsKey?: string | null;
  readonly clientId?: string | null;
  readonly clientSecret?: string | null;
}
