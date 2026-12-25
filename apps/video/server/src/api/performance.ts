/** 유튜브에 공개한 영상의 성과. 화면도 이 타입을 읽는다. */

/** 시청 지속의 한 자리: 영상의 자리(0~1)와 그때 보고 있던 비율(다시 보면 1 을 넘는다). */
export interface RetentionPoint {
  readonly at: number;
  readonly watch: number;
}

/** 편에 남기는 성과. 분석은 하루 이틀 늦고 조회가 적으면 없다(그 칸은 null). */
export interface EpisodePerformance {
  readonly readAt: number;
  readonly views: number;
  readonly likes: number;
  readonly avgViewSec: number | null;
  readonly avgViewPct: number | null;
  readonly retention: readonly RetentionPoint[] | null;
}

/** 시청자가 많이 나간 구간. */
export interface RetentionDrop {
  readonly from: RetentionPoint;
  readonly to: RetentionPoint;
  /** 그 구간이 시작하는 챕터의 제목. 챕터가 없으면 null. */
  readonly chapter: string | null;
}

export interface PerformanceView extends EpisodePerformance {
  /** 성과를 읽은 영상의 길이(초). 그 뒤 영상을 다시 만들었으면 null. */
  readonly videoSec: number | null;
  readonly drops: readonly RetentionDrop[];
}
