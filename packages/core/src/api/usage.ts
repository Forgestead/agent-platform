/** Claude 구독 사용률의 모양. 서버(`usage/plan-reader.ts`)와 화면이 함께 쓴다. */

/** 구독 사용률 창 하나(5시간·7일). */
export interface PlanWindow {
  /** 쓴 비율(%). */
  readonly percent: number;
  /** 리셋 시각(ISO). 모르면 null. */
  readonly resetsAt: string | null;
  /** 리셋 시각을 이 PC 의 시간대로 `MM/dd HH:mm`. */
  readonly resetsAtText: string | null;
}

/** 구독 API 의 사용량 행(`limits[]`). */
export interface PlanLimit {
  readonly kind: string;
  readonly percent: number;
  readonly severity: string;
  readonly resetsAt: string | null;
  readonly active: boolean;
}

/** 구독 사용률. 화면(상단바 배터리, 홈의 사용량 카드)이 `fiveHour`·`sevenDay`·`stale` 을 본다. */
export interface PlanUsage {
  readonly fiveHour: PlanWindow;
  /** SDK 의 한도 이벤트로 만든 값에는 없다. */
  readonly sevenDay: PlanWindow | null;
  readonly limits: readonly PlanLimit[];
  /** 값을 받은 시각(ISO). */
  readonly fetchedAt: string;
  /** api = 구독 사용률 API, sdk = 실행 중 받은 한도 이벤트(`rate_limit_event`). */
  readonly source: 'api' | 'sdk';
  /** 지금 값이 아닐 수 있다: 재시작 전에 받아 둔 값, 다시 읽기에 실패해 남은 앞 값, 실행이 끝난 뒤의 SDK 값. 화면이 「이전 값」으로 보인다. */
  readonly stale?: boolean;
}
