import type { PaceRules, PaceView } from '@api/pace.ts';
import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';

/** 처음 고를 때의 순서. 홈의 메뉴와 같다 */
export const DEFAULT_ORDER: readonly PlatformId[] = ['dev', 'research', 'video'];
export const FIVE_HOUR = [50, 60, 70, 80, 90] as const;
export const DAILY = [5, 10, 15, 20, 30, 50] as const;

/** 고를 수 있는 값. 저장된 값이 목록에 없어도(파일을 직접 고친 것) 사라지지 않게 함께 낸다. */
export function choices(list: readonly number[], saved: number | null): number[] {
  return saved === null || list.includes(saved) ? [...list] : [...list, saved].sort((a, b) => a - b);
}

/** 순서에서 하나를 한 칸 앞으로 */
export function raise(order: readonly PlatformId[], id: PlatformId): PlatformId[] {
  const at = order.indexOf(id);
  const next = [...order];
  if (at > 0) {
    [next[at - 1], next[at]] = [next[at]!, next[at - 1]!];
  }
  return next;
}

/** 규칙을 정한 적이 있는가 */
export function limited(r: PaceRules): boolean {
  return r.fiveHour !== null || r.daily !== null || r.order !== null;
}

/** 쉬는 이유. 같은 이유는 플랫폼을 묶는다. */
export function resting(v: PaceView): { readonly ids: readonly PlatformId[]; readonly text: string }[] {
  const ids = DEFAULT_ORDER.filter((id) => v.holds[id] !== undefined);
  const texts = [...new Set(ids.map((id) => v.holds[id]!.text))];
  return texts.map((text) => ({ ids: ids.filter((id) => v.holds[id]!.text === text), text }));
}
