/** 주소의 `#s=<id>` 가 고른 설정 구획. 없거나 모르는 값이면 첫 구획. */
export function sectionIn<T extends string>(ids: readonly [T, ...T[]], hash: string): T {
  const id = new URLSearchParams(hash.replace(/^#/, '')).get('s');
  return ids.find((x) => x === id) ?? ids[0];
}
