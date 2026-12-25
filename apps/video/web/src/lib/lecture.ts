import {
  type ChannelVideo,
  EPISODE_MAX_SEC,
  EPISODE_STATUS_LABELS,
  type EpisodeStatus,
  type EpisodeView,
  type Privacy,
  type SettingSource,
  type VideoStats,
} from '@api/lecture.ts';

import { needsLook } from './check.ts';

/**
 * 영상 카드(강의의 편, 대본으로 만든 영상)와 채널 화면의 판단(순수 함수, `test/lecture.test.ts`). 서버가 같은 조건을 409 로 막으므로 여기서는 보일 단추만 고른다.
 */

/** 편 카드의 단추. */
export type EpisodeAction = 'approve' | 'rewrite' | 'rerender' | 'upload' | 'reupload' | 'publish' | 'unpublish';

export const ACTION_LABELS: Readonly<Record<EpisodeAction, string>> = {
  approve: '대본 승인하고 영상 생성',
  rewrite: '대본 다시 생성',
  rerender: '영상 다시 생성',
  upload: '유튜브에 업로드',
  reupload: '다시 업로드',
  publish: '공개로 전환',
  unpublish: '비공개로 전환',
};

/** 대본으로 만드는 영상은 대본이 이미 승인된 것이라 새로 만드는 것은 화면 구성이다. */
const SCRIPT_ACTION_LABELS: Readonly<Partial<Record<EpisodeAction, string>>> = {
  approve: '승인하고 영상 생성',
  rewrite: '화면 다시 구성',
};
const SCRIPT_STATUS_LABELS: Readonly<Partial<Record<EpisodeStatus, string>>> = {
  PLANNED: '제작 전',
  WRITING: '화면 구성 중',
  WRITTEN: '화면 구성 완료',
};

export function actionLabel(a: EpisodeAction, ep: EpisodeView): string {
  if (a === 'approve' && needsLook(ep.check)) {
    return '그대로 영상 생성';
  }
  return (
    (ep.source === 'SCRIPT' ? SCRIPT_ACTION_LABELS[a] : undefined) ??
    (ep.ownVideo && a === 'rerender' ? 'AI 영상으로 되돌리기' : ACTION_LABELS[a])
  );
}

export function statusLabel(ep: EpisodeView): string {
  return (ep.source === 'SCRIPT' ? SCRIPT_STATUS_LABELS[ep.status] : undefined) ?? EPISODE_STATUS_LABELS[ep.status];
}

/** 이보다 긴 대본은 화면 설계 하나에 담기 어렵다(강의의 편도 이 길이까지만 나눈다, 서버 `EPISODE_MAX_SEC`). */
export const LONG_SCRIPT_SEC = EPISODE_MAX_SEC;

export function isBusy(ep: EpisodeView): boolean {
  return ep.status === 'WRITING' || ep.status === 'CHECKING' || ep.status === 'RENDERING' || ep.status === 'UPLOADING';
}

/**
 * 편의 상태에서 보일 단추. 첫 단추가 주 단추다.
 * - 대본 승인은 화면 설계만 있고 영상이 없을 때(`WRITTEN`).
 * - 올리기는 유튜브를 연결했고 영상이 있을 때. 이미 올렸으면 「다시 올리기」(새 영상이 생긴다)는 영상을 다시 만든 뒤만.
 */
export function episodeActions(ep: EpisodeView, connected: boolean): EpisodeAction[] {
  if (isBusy(ep)) {
    return [];
  }
  const out: EpisodeAction[] = [];
  const hasVideo = ep.videoSec !== null;
  if (ep.youtube !== null && ep.status === 'UPLOADED') {
    out.push(ep.youtube.privacy === 'public' ? 'unpublish' : 'publish');
  }
  if (ep.visual !== null && !hasVideo) {
    out.push('approve');
  }
  if (hasVideo && connected) {
    if (ep.youtube === null) {
      out.push('upload');
    } else if (ep.status !== 'UPLOADED') {
      out.push('reupload');
    }
  }
  if (ep.visual !== null && hasVideo) {
    out.push('rerender');
  }
  // 사람이 넣은 완성 파일은 다시 쓸 대본이나 화면이 없다
  if (!ep.ownVideo && (ep.status === 'PLANNED' || ep.status === 'FAILED' || ep.visual !== null)) {
    out.push('rewrite');
  }
  return out;
}

/** 강의의 단계 화면 중 편 카드가 있는 둘. */
export type EpisodeScreen = 'lecture' | 'upload';

const UPLOAD_ACTIONS: ReadonlySet<EpisodeAction> = new Set(['upload', 'reupload', 'publish', 'unpublish']);

/** 단계 화면에서 보일 단추: 유튜브에 하는 일은 「업로드」, 나머지는 「제작」. */
export function actionsOn(screen: EpisodeScreen, ep: EpisodeView, connected: boolean): EpisodeAction[] {
  return episodeActions(ep, connected).filter((a) => UPLOAD_ACTIONS.has(a) === (screen === 'upload'));
}

/** 다음으로 갈 때 누르는 단추만 강조한다. 이미 만든 것을 다시 만들거나 내리는 단추는 강조하지 않는다. */
export function isPrimary(a: EpisodeAction, ep: EpisodeView): boolean {
  // 지적이 있으면 반영하는 단추(검증 결과 안)를 강조한다
  if (a === 'approve' && ep.check?.status === 'FOUND') {
    return false;
  }
  // 공개를 예약했으면 기다리면 된다
  if (a === 'publish' && ep.youtube?.publishAt != null) {
    return false;
  }
  return a === 'rewrite' ? ep.visual === null : a === 'approve' || a === 'upload' || a === 'publish';
}

/** 「업로드」에 보일 편: 영상이 있거나 이미 업로드했다. */
export function onUpload(ep: EpisodeView): boolean {
  return ep.videoSec !== null || ep.youtube !== null;
}

export interface LectureSummary {
  readonly episodes: number;
  readonly withVideo: number;
  readonly uploaded: number;
  readonly published: number;
  readonly busy: number;
  readonly failed: number;
  /** 만든 영상 길이의 합(초). */
  readonly videoSec: number;
}

export function lectureSummary(list: readonly EpisodeView[]): LectureSummary {
  return {
    episodes: list.length,
    withVideo: list.filter((e) => e.videoSec !== null).length,
    uploaded: list.filter((e) => e.youtube !== null).length,
    published: list.filter((e) => e.youtube?.privacy === 'public').length,
    busy: list.filter(isBusy).length,
    failed: list.filter((e) => e.status === 'FAILED').length,
    videoSec: list.reduce((s, e) => s + (e.videoSec ?? 0), 0),
  };
}

/** 주제 승인 단추를 보일까: 주제 승인을 켰고 아직 쓰지 않은 편이 있다. */
export function waitingTopicApproval(approveTopics: boolean, list: readonly EpisodeView[]): boolean {
  return approveTopics && list.length > 0 && list.some((e) => e.status === 'PLANNED') && !list.some(isBusy);
}

/** 통계 한 줄(조회수, 좋아요, 시청 시간). 분석이 아직 없으면 그렇게 적는다. */
export function statsLine(s: VideoStats | undefined): string {
  if (s === undefined) {
    return '통계 없음';
  }
  if (!s.found) {
    return '유튜브에서 삭제된 영상입니다';
  }
  const parts = [`조회 ${s.views.toLocaleString('ko-KR')}`, `좋아요 ${s.likes.toLocaleString('ko-KR')}`];
  if (s.watchMinutes === null) {
    parts.push('시청 시간 집계 전(1~2일 소요)');
  } else {
    parts.push(`시청 ${Math.round(s.watchMinutes).toLocaleString('ko-KR')}분`);
    if (s.avgViewSec !== null) {
      parts.push(
        `평균 ${Math.floor(s.avgViewSec / 60)}분 ${Math.round(s.avgViewSec % 60)}초${s.avgViewPct === null ? '' : `(${Math.round(s.avgViewPct)}%)`}`,
      );
    }
  }
  return parts.join(', ');
}

/** 과목 이름 칸의 자리 표시: 비우면 프로젝트 이름. */
export function courseOf(course: string | null, projectName: string): string {
  return course ?? projectName;
}

/** 설정 값의 출처 글(설정 화면의 배지). */
export function sourceLabel(source: SettingSource): string {
  return source === 'screen' ? '저장됨' : source === 'env' ? '.env 값 사용 중' : '없음';
}

/** 채널 화면에서 고르는 공개 범위(null 이면 전체). */
export type ChannelFilter = Privacy | null;

export interface ChannelGroup {
  readonly course: string;
  readonly playlistUrl: string | null;
  readonly videos: readonly ChannelVideo[];
}

/** 과목(재생목록)별로 묶는다. 과목의 차례는 새로 업로드한 영상이 있는 것부터다(서버가 새것부터 준다). */
export function channelGroups(list: readonly ChannelVideo[], filter: ChannelFilter): ChannelGroup[] {
  const groups = new Map<string, ChannelVideo[]>();
  for (const v of list) {
    if (filter === null || v.youtube.privacy === filter) {
      groups.set(v.course, [...(groups.get(v.course) ?? []), v]);
    }
  }
  return [...groups].map(([course, videos]) => ({ course, playlistUrl: videos[0]!.playlistUrl, videos }));
}

/** 채널 전체의 합. 시청 시간은 집계된 영상만 더하고, 하나도 없으면 null. */
export function channelTotals(stats: readonly VideoStats[]): { views: number; likes: number; watchMinutes: number | null } {
  const watched = stats.filter((s) => s.watchMinutes !== null);
  return {
    views: stats.reduce((n, s) => n + s.views, 0),
    likes: stats.reduce((n, s) => n + s.likes, 0),
    watchMinutes: watched.length === 0 ? null : watched.reduce((n, s) => n + s.watchMinutes!, 0),
  };
}
