/**
 * 연구와 영상은 목록이 아니라 프로젝트 하나를 바로 연다. 마지막에 본 것이 있으면 그것을, 없거나 사라졌으면 첫째를 연다.
 * 저장하지 못해도(비공개 창) 첫째를 열 뿐이다.
 */
const KEY = (kind: string): string => `last:${kind}`;

export function lastSeen(kind: string): number | null {
  try {
    const n = Number(localStorage.getItem(KEY(kind)));
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function keepSeen(kind: string, id: number): void {
  try {
    localStorage.setItem(KEY(kind), String(id));
  } catch {
    // 다음에 첫째를 연다
  }
}

export const pickProject = <T extends { readonly id: number }>(list: readonly T[], last: number | null): T | null =>
  list.find((p) => p.id === last) ?? list[0] ?? null;
