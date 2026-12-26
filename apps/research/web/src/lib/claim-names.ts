import type { ClaimCheckView } from '@api/views.ts';

/** 주장 ID 에서 쉬운 이름으로(시험: test/claim-names.test.ts). 이름은 방향 점검이 짓고 사람이 고친다. 없는 주장은 넣지 않는다. */
export type ClaimNames = ReadonlyMap<string, string>;

export function claimNames(items: ClaimCheckView['items']): ClaimNames {
  return new Map(items.flatMap((i) => (i.name === null ? [] : [[i.claim, i.name.name] as const])));
}

/** 글 한 줄에 적을 때: `증설의 한계(H4)`. 이름이 없으면 ID 만. */
export function claimText(names: ClaimNames, id: string): string {
  const name = names.get(id);
  return name === undefined ? id : `${name}(${id})`;
}

export function claimsText(names: ClaimNames, ids: readonly string[]): string {
  return ids.map((id) => claimText(names, id)).join(', ');
}
