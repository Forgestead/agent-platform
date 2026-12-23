import { itemFields, PLAN_META_LABELS } from '../api/item-fields.ts';
import type { ItemKey, PlanData, ScriptData, StageData, StageName, VersionDiff } from '../api/stage-data.ts';

/**
 * 판 사이 바뀐 항목(설계 6.5 검토 막대). 항목마다 열쇠를 정해 앞 판과 비교한다.
 * 열쇠는 피드백 코멘트의 열쇠와 같다(`api/stage-data.ts` 의 `ItemKey`).
 * 대본의 읽는 시간·넘침, 합계처럼 서버가 계산한 값은 비교하지 않는다.
 */

/** 항목 열쇠 -> 비교할 내용(칸 값의 JSON). 칸은 화면의 「앞 판 나란히」와 같은 `itemFields` 다. */
export function itemsOf(stage: StageName, data: StageData): Map<ItemKey, string> {
  const items = new Map<ItemKey, string>();
  for (const [key, fields] of itemFields(stage, data)) {
    items.set(key, JSON.stringify(fields.map((f) => f.value)));
  }
  return items;
}

export function diffVersions(stage: StageName, before: StageData | null, after: StageData, fromVersion: number | null): VersionDiff {
  if (before === null) {
    return { fromVersion: null, added: 0, removed: 0, changed: 0, items: {} };
  }
  const a = itemsOf(stage, before);
  const b = itemsOf(stage, after);
  const items: Record<ItemKey, 'added' | 'removed' | 'changed'> = {};
  let added = 0;
  let removed = 0;
  let changed = 0;
  for (const [key, value] of b) {
    const old = a.get(key);
    if (old === undefined) {
      items[key] = 'added';
      added++;
    } else if (old !== value) {
      items[key] = 'changed';
      changed++;
    }
  }
  for (const key of a.keys()) {
    if (!b.has(key)) {
      items[key] = 'removed';
      removed++;
    }
  }
  return { fromVersion, added, removed, changed, items };
}

/** 항목 열쇠를 사람이 읽는 이름으로(프롬프트의 피드백 줄, 화면). */
export function itemLabel(stage: StageName, data: StageData, key: ItemKey): string {
  const [kind, id = ''] = splitKey(key);
  if (kind === 'meta') {
    return PLAN_META_LABELS[id as keyof typeof PLAN_META_LABELS] ?? id;
  }
  if (kind === 'message' && stage === 'PLAN') {
    const text = (data as PlanData).keyMessages[Number(id) - 1];
    return text === undefined ? `핵심 메시지 ${id}` : `핵심 메시지 ${id} 「${text}」`;
  }
  if (kind === 'section') {
    const sections = stage === 'PLAN' ? (data as PlanData).sections : stage === 'SCRIPT' ? (data as ScriptData).sections : [];
    const name = sections.find((s) => s.id === id)?.name;
    return name === undefined ? `구성 ${id}` : `구성 「${name}」(${id})`;
  }
  if (kind === 'scene') {
    return `장면 ${id}`;
  }
  return key;
}

function splitKey(key: ItemKey): [string, string | undefined] {
  const colon = key.indexOf(':');
  return colon < 0 ? [key, undefined] : [key.slice(0, colon), key.slice(colon + 1)];
}
