/**
 * 연동(포트 구현체) 상태의 모양 — `platform/port-health.ts` 와 제품의 상태 API·화면이 함께 쓴다.
 * 화면의 연동 카드 줄(`PortEntry`)·응답(`PlatformInfo`)처럼 제품마다 다른 모양은 제품에 둔다.
 */

/** ok(정상) / warn(동작하지만 주의) / down(최근 호출 실패·연결 없음) */
export type HealthStatus = 'ok' | 'warn' | 'down';

export interface PortHealth {
  readonly provider: string;
  readonly status: HealthStatus;
  /** 한 줄 상태 설명 */
  readonly summary: string;
  /** 화면에 그대로 나열할 부가 정보(비밀값 금지). 넣은 순서대로 보인다. */
  readonly details: Record<string, unknown>;
}

/** 연결 테스트 결과(`POST /api/platform/test`). */
export interface TestResult {
  readonly ok: boolean;
  readonly message: string;
  readonly elapsedMs: number;
}
