/** 현황 카드에 처음 보이는 열린 할 일 수. 나머지는 「더 보기」로 편다(최근 활동이 아래로 밀리지 않게). */
export const TODO_LIMIT = 6;

/**
 * 보일 열린 할 일과 접힌 수. 펼치지 않았으면 앞의 `limit` 개만 보이되, 이 화면에서 방금 적은 할 일(`keep`)은
 * 순서가 뒤라도 보인다(적었는데 사라져 보이지 않게).
 */
export function visibleTodos<T extends { readonly id: number }>(
  open: readonly T[],
  expanded: boolean,
  keep: ReadonlySet<number>,
  limit = TODO_LIMIT,
): { readonly shown: readonly T[]; readonly hidden: number } {
  if (expanded || open.length <= limit) {
    return { shown: open, hidden: 0 };
  }
  const shown = open.filter((t, i) => i < limit || keep.has(t.id));
  return { shown, hidden: open.length - shown.length };
}
