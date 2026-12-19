import type { JobEventView } from '@api/types.ts';

/**
 * 작업 활동 두 목록을 합친다: id 로 겹침을 빼고 id 순(= 일어난 순서)으로. 서랍은 작업 기록을 읽는 동안에도 실시간 활동을
 * 받으므로, 읽은 기록으로 목록을 덮지 않고 이것으로 합친다. 같은 id 면 먼저 온 쪽(`a`)을 둔다.
 */
export function mergeEvents(a: readonly JobEventView[], b: readonly JobEventView[]): readonly JobEventView[] {
  if (b.length === 0) {
    return a;
  }
  if (a.length === 0) {
    return b;
  }
  const byId = new Map<number, JobEventView>();
  for (const e of b) {
    byId.set(e.id, e);
  }
  for (const e of a) {
    byId.set(e.id, e);
  }
  return [...byId.values()].sort((x, y) => x.id - y.id);
}
