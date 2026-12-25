import type { PaceHold } from '@forgestead/agent-core/api/auto.ts';
import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';

/** 새 자동 작업을 언제 시작해도 되는지의 규칙. 사람이 시킨 작업과 이미 시작한 작업에는 걸지 않는다. */
export interface PaceRules {
  /** 모든 플랫폼의 자동 진행을 일시정지했다. */
  readonly paused: boolean;
  /** 5시간 사용량이 이 비율(%)에 이르면 쉰다. null 이면 제한 없음. */
  readonly fiveHour: number | null;
  /** 하루에 주간 한도의 몇 % 까지 쓸지. null 이면 제한 없음. */
  readonly daily: number | null;
  /** 먼저 할 플랫폼부터. null 이면 순서 없이 함께 한다. */
  readonly order: readonly PlatformId[] | null;
}

export const NO_RULES: PaceRules = { paused: false, fiveHour: null, daily: null, order: null };

/** `GET /api/pace`, `PUT /api/pace` */
export interface PaceView {
  readonly rules: PaceRules;
  readonly holds: Partial<Record<PlatformId, PaceHold>>;
  /** 오늘 쓴 주간 한도의 비율(%). 아직 모르면 null. */
  readonly today: number | null;
}
