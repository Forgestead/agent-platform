import type { TitleChoice } from './publish-kit.ts';
import type { EpisodeVisual } from './visual.ts';

/** 쇼츠: 본편을 짧게 요약한 세로 영상. 본편의 3D 장면을 새 말과 샷으로 다시 찍는다. 화면도 이 타입을 읽는다. */

export const SHORT_TITLES = 2;
/** 어림 길이(초). 유튜브는 3분까지 쇼츠로 받지만 짧을수록 끝까지 본다. */
export const SHORT_SEC = { min: 15, max: 58 } as const;
export const SHORT_SAY_MAX = 160;

/**
 * - `MAKING`: 작업이 줄에 있거나 돈다. 다시 만드는 중이면 앞의 것이 남아 있다.
 * - `READY`: 다 만들었다.
 * - `FAILED`: 만들지 못했다(`error`). 앞에 만든 것이 있으면 그것을 쓸 수 있다.
 */
export type ShortState = 'MAKING' | 'READY' | 'FAILED';

export interface ShortBeat {
  /** 이 말이 시작하는 때(초). */
  readonly at: number;
  readonly say: string;
  /** 이 대목이 하는 일 한 줄(사람에게 보인다). */
  readonly note: string;
}

/** 다 만든 쇼츠. */
export interface ShortVideo {
  readonly visual: EpisodeVisual;
  readonly seconds: number;
  readonly beats: readonly (ShortBeat & { /** 정지 화면(쇼츠 폴더 기준). */ readonly still: string | null })[];
  readonly titles: readonly TitleChoice[];
  /** AI 검증이 찾았지만 고치지 못하고 남은 것. 0.44.0 앞에 만든 쇼츠에는 없다. */
  readonly issues?: readonly string[];
  /** 고른 제목의 차례(0부터). */
  readonly title: number;
}

/** 편에 남기는 쇼츠. */
export interface Short {
  readonly state: ShortState;
  readonly jobId: number | null;
  readonly error: string | null;
  /** 본편과 함께 업로드한다. */
  readonly use: boolean;
  /** 아직 한 번도 만들지 못했으면 null. */
  readonly video: ShortVideo | null;
}

export interface ShortVideoView extends Omit<ShortVideo, 'visual' | 'beats'> {
  readonly beats: readonly (ShortBeat & { readonly stillUrl: string | null })[];
  readonly videoUrl: string;
  readonly posterUrl: string;
}

export interface ShortView extends Omit<Short, 'jobId' | 'video'> {
  readonly video: ShortVideoView | null;
}

/** 사람이 바꾸는 칸. 준 것만 바뀐다. */
export interface ShortPatch {
  readonly use?: boolean;
  readonly title?: number;
  /** 제목 후보의 글(차례대로 모두). */
  readonly titles?: readonly string[];
}
