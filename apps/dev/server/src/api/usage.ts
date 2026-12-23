/**
 * 토큰 사용량 API(`GET /api/usage`)의 응답 모양 — 서버(`usage/usage-service.ts`)와 화면(상단바 배터리)이 함께 쓴다.
 * 키와 값 형식은 Java `UsageService.summary()` 와 같다.
 */

import type { PlanUsage } from '@forgestead/agent-core/api/usage.ts';

export type { PlanLimit, PlanUsage, PlanWindow } from '@forgestead/agent-core/api/usage.ts';

/** 화면에 내려 주는 한도 상태. */
export interface LimitInfo {
  readonly active: boolean;
  readonly until: string | null;
  readonly untilText: string | null;
  readonly lastHitAt: string | null;
  readonly message: string | null;
}

/** 호출 수와 토큰(입력은 캐시 읽기·쓰기 포함). */
export interface TokenTotals {
  readonly calls: number;
  readonly in: number;
  readonly out: number;
}

/** 배터리 게이지: 구독 사용률이 있으면 그것, 없으면 토큰 집계 ÷ 용량(학습값 또는 설정 예산) 추정. */
export interface UsageBudget {
  readonly source: 'plan' | 'estimate';
  readonly capacity: number;
  /** 최근 5시간 토큰(입력+출력). */
  readonly used: number;
  readonly usedPct: number;
  readonly remainingPct: number;
  /** 용량이 한도에 걸린 시점의 사용량에서 배운 값인지(아니면 설정 예산). */
  readonly learned: boolean;
}

/** `GET /api/usage` 의 응답. */
export interface UsageSummary {
  readonly windows: { readonly '5h': TokenTotals; readonly '24h': TokenTotals; readonly '7d': TokenTotals };
  /** 최근 24시간 모델별(토큰이 많은 순). */
  readonly byModel24h: readonly (TokenTotals & { readonly model: string })[];
  /** 최근 24시간 출처별(agent·research·maintain·workspace — 처음 나온 순). */
  readonly bySource24h: readonly (TokenTotals & { readonly source: string })[];
  /** 최근 24시간 시간대별 토큰(오래된 → 최근, 마지막 칸이 지금 시간). */
  readonly hourly24h: readonly number[];
  readonly limitHits24h: number;
  readonly limit: LimitInfo;
  readonly budget: UsageBudget;
  readonly plan: PlanUsage | null;
  /** 구독 사용률이 없을 때만: 구독 API 를 왜 못 읽었는지(경로·토큰 없음). */
  readonly planError: string | null;
}
