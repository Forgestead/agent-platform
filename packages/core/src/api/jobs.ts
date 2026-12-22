/** 작업 줄의 상태(화면으로 가는 모양). 서버의 `QueueStatus`(`jobs/events.ts`)에서 시각을 밀리초로 바꾼 것이다. */
export interface QueueView {
  /** 지금 도는 작업 id. */
  readonly running: number | null;
  /** 줄 선 작업 수. */
  readonly queued: number;
  /** 사용량 한도로 멈췄으면 풀리는 시각(밀리초). */
  readonly pausedUntil: number | null;
  /** 멈춘 까닭(한도 글). */
  readonly pauseReason: string | null;
}
