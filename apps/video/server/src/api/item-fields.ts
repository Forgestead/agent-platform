/**
 * 검토 항목의 칸 — 판 비교(서버 `stage/diff.ts`)와 화면의 「앞 판 나란히」가 함께 쓴다. 같은 폴더의 파일만 가져온다.
 *
 * 항목 열쇠는 피드백 코멘트의 열쇠와 같다(`stage-data.ts` 의 `ItemKey`). 칸은 사람이 고친 값만 담는다: 대본의 읽는
 * 시간, 넘침, 합계처럼 서버가 계산한 값과 기획의 `madeWith` 는 넣지 않는다(바뀐 항목으로 세지 않게).
 */
import type { ItemKey, PageRef, PlanData, ScenesData, ScriptData, StageData, StageName } from './stage-data.ts';
import { SHOT_LABELS } from './stage-data.ts';

/** 칸의 값: 글, 초(숫자), 자료 자리 목록. 화면이 종류에 맞춰 그린다. */
export type FieldValue = string | number | readonly PageRef[];

export interface ItemField {
  /** 칸 이름(화면에 보인다). */
  readonly name: string;
  readonly value: FieldValue;
}

/** 기획의 머리 칸과 이름. 순서는 화면에 보이는 순서. */
export const PLAN_META_LABELS: Readonly<Record<'title' | 'audience' | 'goal' | 'durationSec' | 'tone', string>> = {
  title: '제목',
  audience: '대상 시청자',
  goal: '목표',
  durationSec: '길이',
  tone: '말투',
};

/** 항목 열쇠 -> 칸 목록. 순서는 화면에 보이는 순서. */
export function itemFields(stage: StageName, data: StageData): Map<ItemKey, readonly ItemField[]> {
  const items = new Map<ItemKey, readonly ItemField[]>();
  if (stage === 'PLAN') {
    const plan = data as PlanData;
    for (const [field, name] of Object.entries(PLAN_META_LABELS)) {
      items.set(`meta:${field}`, [{ name, value: plan[field as keyof typeof PLAN_META_LABELS] }]);
    }
    plan.keyMessages.forEach((m, i) => items.set(`message:${i + 1}`, [{ name: '내용', value: m }]));
    for (const s of plan.sections) {
      items.set(`section:${s.id}`, [
        { name: '이름', value: s.name },
        { name: '초', value: s.seconds },
        { name: '요약', value: s.summary },
        { name: '쓸 자료', value: s.materials },
      ]);
    }
  } else if (stage === 'SCRIPT') {
    for (const s of (data as ScriptData).sections) {
      items.set(`section:${s.id}`, [
        { name: '이름', value: s.name },
        { name: '초', value: s.seconds },
        { name: '내레이션', value: s.narration },
        { name: '화면 텍스트', value: s.onScreenText },
      ]);
    }
  } else {
    for (const s of (data as ScenesData).scenes) {
      items.set(`scene:${s.no}`, [
        { name: '초', value: s.seconds },
        { name: '화면', value: s.visual },
        { name: '내레이션', value: s.narration },
        { name: '자료', value: s.sources },
        { name: '종류', value: SHOT_LABELS[s.shot] },
        { name: '메모', value: s.note },
        { name: '구성', value: s.sectionId ?? '' },
      ]);
    }
  }
  return items;
}

/** 두 칸 값이 같은가(자료 목록은 차례까지 같아야 같다). */
export function sameValue(a: FieldValue, b: FieldValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 앞 판과 다른 칸만(같은 이름끼리 견준다). 앞 판에 없는 칸은 앞 값을 null 로 둔다. */
export function changedFields(
  before: readonly ItemField[],
  after: readonly ItemField[],
): { readonly name: string; readonly before: FieldValue | null; readonly after: FieldValue }[] {
  return after
    .map((f) => ({ name: f.name, before: before.find((b) => b.name === f.name)?.value ?? null, after: f.value }))
    .filter((f) => f.before === null || !sameValue(f.before, f.after));
}
