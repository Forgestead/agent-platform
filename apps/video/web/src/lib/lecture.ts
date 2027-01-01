import {
  EPISODE_BUSY,
  EPISODE_MAX_SEC,
  EPISODE_STATUS_LABELS,
  type EpisodeStatus,
  type EpisodeView,
  type SettingSource,
  UPLOAD_WAITING_LABEL,
  type VideoNumbers,
} from '@api/lecture.ts';
import { reviewWaits } from '@api/review.ts';
import type { VideoStep } from '@api/screens.ts';

import { needsLook } from './check.ts';

/**
 * 영상 하나의 판단(순수 함수, `test/lecture.test.ts`). 서버가 같은 조건을 409 로 막으므로 여기서는 보일 단추만 고른다.
 */

/** 영상의 단추. */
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
  if (a === 'approve' && (needsLook(ep.check) || reviewWaits(ep.review?.status ?? null))) {
    return '그대로 영상 생성';
  }
  if (a === 'rewrite' && ep.source === 'NOTES' && ep.visual === null) {
    return '대본 만들기';
  }
  return (
    (ep.source === 'SCRIPT' ? SCRIPT_ACTION_LABELS[a] : undefined) ??
    (ep.ownVideo && a === 'rerender' ? 'AI 영상으로 되돌리기' : ACTION_LABELS[a])
  );
}

export function statusLabel(ep: EpisodeView): string {
  if (ep.uploadWaiting) {
    return UPLOAD_WAITING_LABEL;
  }
  return (ep.source === 'SCRIPT' ? SCRIPT_STATUS_LABELS[ep.status] : undefined) ?? EPISODE_STATUS_LABELS[ep.status];
}

/** 이보다 긴 대본은 화면 설계 하나에 담기 어렵다(자료에서 나누는 영상도 이 길이까지다, 서버 `EPISODE_MAX_SEC`). */
export const LONG_SCRIPT_SEC = EPISODE_MAX_SEC;

export function isBusy(ep: EpisodeView): boolean {
  return EPISODE_BUSY.has(ep.status);
}

/**
 * 영상의 상태에서 보일 단추. 첫 단추가 주 단추다.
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

/** 영상을 보이는 화면: 영상의 단계(공개 준비는 따로 있다), 승인한 대본으로 만드는 「제작」. */
export type CardScreen = Exclude<VideoStep, 'publish'> | 'finish';

const SCREEN_ACTIONS: Readonly<Record<CardScreen, readonly EpisodeAction[]>> = {
  topic: ['rewrite'],
  script: ['approve', 'rewrite'],
  making: ['approve', 'rerender'],
  finish: ['approve', 'rerender', 'rewrite'],
  upload: ['upload', 'reupload', 'publish', 'unpublish'],
};

/** 그 화면에서 보일 단추. 주제 화면에서는 아직 쓰지 않은 대본만 만든다. */
export function actionsOn(screen: CardScreen, ep: EpisodeView, connected: boolean): EpisodeAction[] {
  return episodeActions(ep, connected).filter((a) => SCREEN_ACTIONS[screen].includes(a) && (screen !== 'topic' || ep.visual === null));
}

/** 다음으로 갈 때 누르는 단추만 강조한다. 이미 만든 것을 다시 만들거나 내리는 단추는 강조하지 않는다. */
export function isPrimary(a: EpisodeAction, ep: EpisodeView): boolean {
  // 지적이 있으면 반영하는 단추(검증 결과 안)를 강조한다
  if (a === 'approve' && (ep.check?.status === 'FOUND' || ep.review?.status === 'FOUND')) {
    return false;
  }
  // 공개를 예약했으면 기다리면 된다
  if (a === 'publish' && ep.youtube?.publishAt != null) {
    return false;
  }
  return a === 'rewrite' ? ep.visual === null : a === 'approve' || a === 'upload' || a === 'publish';
}

/** 통계 한 줄(조회수, 좋아요, 시청 시간). 분석이 아직 없으면 그렇게 적는다. */
export function statsLine(s: (VideoNumbers & { readonly found: boolean }) | undefined): string {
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

/** 설정 값의 출처 글(설정 화면의 배지). */
export function sourceLabel(source: SettingSource): string {
  return source === 'screen' ? '저장됨' : source === 'env' ? '.env 값 사용 중' : '없음';
}
