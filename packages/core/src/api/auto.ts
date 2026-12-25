/** 자동 진행의 모양. 이 파일은 아무것도 가져오지 않는다(화면 묶음에 서버 코드가 딸려 가지 않게). */

/** 자동 진행을 도는 시간대. `from` 시부터 `to` 시 앞까지(이 PC 의 시각). `from` 이 더 크면 자정을 넘긴다. */
export interface HourRange {
  readonly from: number;
  readonly to: number;
}

/**
 * 통합 화면이 새 자동 작업을 막은 이유.
 * - `paused`: 사람이 모두 일시정지했다.
 * - `usage`: 정해 둔 사용량을 다 썼다.
 * - `order`: 순서가 앞선 플랫폼이 작업 중이다.
 */
export type PaceKind = 'paused' | 'usage' | 'order';

export interface PaceHold {
  readonly kind: PaceKind;
  /** 화면에 그대로 보일 글 */
  readonly text: string;
}
