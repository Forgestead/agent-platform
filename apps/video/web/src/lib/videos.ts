import type { EpisodeView, LectureSettings } from '@api/lecture.ts';
import { reviewWaits } from '@api/review.ts';
import type { ProjectRoute } from '@api/screens.ts';
import { videoEntry, videoRoute, type VideoState } from '@api/video-steps.ts';

import { needsLook } from './check.ts';
import { chosenThumbnail } from './kit.ts';

/** 재생목록 화면의 계산(순수 함수, `test/videos.test.ts`). 단계와 상태의 규칙은 서버와 같은 `@api/video-steps.ts` 를 쓴다. */

export function titleOf(ep: EpisodeView): string {
  return ep.kit?.titles[ep.kit.title]?.title ?? (ep.ownVideo ? null : ep.visual?.title) ?? ep.title;
}

export function videoState(ep: EpisodeView, settings: Pick<LectureSettings, 'approveScripts'>): VideoState {
  return {
    id: ep.id,
    title: titleOf(ep),
    source: ep.source,
    status: ep.status,
    failedStep: ep.failedStep,
    waits: waitsOf(ep, settings),
    hasScript: ep.visual !== null,
    ownVideo: ep.ownVideo,
    videoSec: ep.videoSec,
    kit: ep.kit !== null,
    shortMaking: ep.short?.state === 'MAKING',
    privacy: ep.youtube?.privacy ?? null,
    scheduled: ep.youtube?.publishAt != null,
  };
}

function waitsOf(ep: EpisodeView, settings: Pick<LectureSettings, 'approveScripts'>): VideoState['waits'] {
  const review = reviewWaits(ep.review?.status ?? null);
  if (ep.status === 'WRITTEN') {
    return needsLook(ep.check) ? 'check' : review ? 'review' : settings.approveScripts ? 'script' : null;
  }
  return ep.status === 'RENDERED' && !ep.ownVideo && review ? 'review' : null;
}

/** 재생목록의 한 줄: 상태 배지, 설명 한 줄, 다음에 누를 단추. */
export interface VideoRow {
  readonly badge: readonly [className: string, text: string];
  readonly note: string;
  /** `write` 는 바로 대본을 만들고, `watch` 는 유튜브를 연다. 나머지는 그 단계를 연다. */
  readonly action: { readonly kind: 'write' | 'watch' | 'open'; readonly label: string; readonly primary: boolean };
  /** 제목을 누르면 여는 단계. */
  readonly route: ProjectRoute;
}

export function videoRow(ep: EpisodeView, settings: Pick<LectureSettings, 'approveScripts'>): VideoRow {
  const v = videoState(ep, settings);
  const at = videoEntry(v);
  const route = videoRoute(ep.projectId, v, at.step);
  // 승인한 대본으로 만드는 영상의 화면 구성은 「제작」에 든다
  const script = ep.source === 'SCRIPT';
  const label = script && at.step === 'script' ? '제작' : at.label;
  const open = (label: string, primary = false): VideoRow['action'] => ({ kind: 'open', label, primary });
  switch (at.state) {
    case 'done':
      return { badge: ['ok', at.note], note: '업로드 완료', action: { kind: 'watch', label: '유튜브에서 보기', primary: false }, route };
    case 'run':
      return {
        badge: ['run', ep.uploadWaiting ? '업로드 대기 중' : at.note],
        note: `${label} 단계를 진행하고 있습니다`,
        action: open('진행 보기'),
        route,
      };
    case 'err':
      return { badge: ['err', `${label} 실패`], note: ep.error ?? '작업이 실패했습니다', action: open('확인하기', true), route };
    case 'wait':
      return { badge: ['wait', label], note: waitNote(ep, v, at.step), action: open('확인하기', true), route };
    default:
      break;
  }
  if (at.step === 'publish') {
    return { badge: ['info', '영상 완성'], note: '영상이 완성됐습니다', action: open('공개 준비하기'), route };
  }
  if (at.step === 'making') {
    return { badge: ['info', '대본 완성'], note: '대본이 완성됐습니다', action: open('영상 만들기'), route };
  }
  if (script) {
    return { badge: ['gray', '제작 전'], note: '대본을 승인했습니다', action: open('이어서 하기'), route };
  }
  return {
    badge: ['gray', '대본 전'],
    note: ep.note === null ? '주제와 제목만 정했습니다' : '주제를 직접 입력했습니다',
    action: { kind: 'write', label: '대본 만들기', primary: false },
    route,
  };
}

function waitNote(ep: EpisodeView, v: VideoState, step: string): string {
  if (step === 'publish') {
    return `썸네일과 제목 후보가 나왔습니다${ep.short?.state === 'READY' ? '. 쇼츠도 완성됐습니다' : ''}`;
  }
  if (step === 'upload') {
    return '비공개로 업로드했습니다. 확인하고 공개하세요';
  }
  return v.waits === 'script'
    ? `${ep.source === 'SCRIPT' ? '화면 구성을' : '대본을'} 확인하고 승인하세요`
    : `${v.waits === 'check' ? '대본' : '영상'} 검증에서 나온 지적을 확인하세요`;
}

/** 재생목록 줄의 그림: 고른 썸네일이나 첫 그림. 같은 영상을 다시 만들면 주소가 같아 길이를 붙인다. */
export function imageOf(ep: EpisodeView): string | null {
  const url = ep.kit === null ? ep.posterUrl : chosenThumbnail(ep, ep.kit);
  return url === null ? null : `${url}${url.includes('?') ? '&' : '?'}v=${ep.videoSec ?? 0}`;
}

export interface Counts {
  readonly total: number;
  readonly made: number;
  readonly published: number;
  readonly waiting: number;
}

export function countsOf(list: readonly EpisodeView[], settings: Pick<LectureSettings, 'approveScripts'>): Counts {
  return {
    total: list.length,
    made: list.filter((e) => e.videoSec !== null || e.youtube !== null).length,
    published: list.filter((e) => e.youtube?.privacy === 'public').length,
    waiting: list.filter((e) => videoEntry(videoState(e, settings)).state === 'wait').length,
  };
}

/** `영상 12개, 완성 4개, 공개 1개`. 0 인 것은 적지 않는다. */
export function countText(c: Pick<Counts, 'total' | 'made' | 'published'>, sep = ', '): string {
  return [`영상 ${c.total}개`, c.made === 0 ? null : `완성 ${c.made}개`, c.published === 0 ? null : `공개 ${c.published}개`]
    .filter((x) => x !== null)
    .join(sep);
}

/** 처음에 보이는 줄 수. 시작한 영상은 모두 보이고, 뒤에 이어지는 대본 전 영상만 접는다. */
export const ROWS_SHOWN = 6;

export function shownCount(list: readonly EpisodeView[]): number {
  const last = list.findLastIndex((e) => e.status !== 'PLANNED');
  const shown = Math.max(ROWS_SHOWN, last + 1);
  // 하나만 남기고 접지 않는다
  return list.length - shown <= 1 ? list.length : shown;
}
