import type { PlanUsage } from '../api/usage.ts';
import { findClaude } from '../claude/locator.ts';
import { readPlanLimits } from '../claude/plan-limits.ts';
import { KnownPlan, PlanReader } from './plan-reader.ts';

/**
 * 제품이 상태(`/api/shell/status`)에 실을 구독 사용률. 기다리지 않고 마지막에 알던 값을 주고 뒤에서 읽어 둔다.
 * 처음 부를 때까지 아무것도 읽지 않는다. `executable` 이 없으면 이 PC 의 `claude` 를 찾는다.
 */
export function knownPlan(options: { readonly executable: string | null; readonly ghConfigPrefix: string }): () => PlanUsage | null {
  const { executable, ghConfigPrefix } = options;
  const reader = new PlanReader({
    claudeLimits: () => readPlanLimits({ executable: () => executable ?? findClaude('claude'), ghConfigPrefix }),
  });
  const known = new KnownPlan(() => reader.read());
  return () => known.get();
}
