import type { EpisodeView, SettingSource, VideoStats } from '@api/lecture.ts';

/**
 * 강의 영상 화면의 판단(순수 함수, `test/lecture.test.ts`). 서버가 같은 조건을 409 로 막으므로 여기서는 보일 단추만 고른다.
 */

/** 편 카드의 단추. */
export type EpisodeAction = 'approve' | 'rewrite' | 'rerender' | 'upload' | 'reupload' | 'publish' | 'unpublish';

export const ACTION_LABELS: Readonly<Record<EpisodeAction, string>> = {
  approve: '대본 승인(영상 만들기)',
  rewrite: '대본, 화면 다시 쓰기',
  rerender: '영상 다시 만들기',
  upload: '유튜브에 올리기',
  reupload: '유튜브에 다시 올리기',
  publish: '공개로 바꾸기',
  unpublish: '비공개로 되돌리기',
};

export function isBusy(ep: EpisodeView): boolean {
  return ep.status === 'WRITING' || ep.status === 'RENDERING' || ep.status === 'UPLOADING';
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
  if (ep.status === 'PLANNED' || ep.status === 'FAILED' || ep.visual !== null) {
    out.push('rewrite');
  }
  return out;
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
  const parts = [`조회 ${s.views.toLocaleString('ko-KR')}`, `좋아요 ${s.likes.toLocaleString('ko-KR')}`];
  if (s.watchMinutes === null) {
    parts.push('시청 시간 집계 전(하루 이틀 걸립니다)');
  } else {
    parts.push(`시청 ${Math.round(s.watchMinutes).toLocaleString('ko-KR')}분`);
    if (s.avgViewSec !== null) {
      parts.push(`평균 ${Math.floor(s.avgViewSec / 60)}분 ${Math.round(s.avgViewSec % 60)}초`);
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
