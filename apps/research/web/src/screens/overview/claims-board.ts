import type { ClaimStatus } from '@api/harness.ts';
import type { ClaimCheckItem } from '@api/views.ts';

/** 「주장별 현황」 표의 줄(순수 함수, 시험: test/claims-board.test.ts). */

export interface BoardRow {
  readonly id: string;
  readonly title: string | null;
  /** 우리 근거. 핵심 주장(CC)이나 기준 문서가 없는 연구면 null. */
  readonly status: ClaimStatus | null;
  /** 선행연구와 견준 것. 비교한 문헌이 없으면 null. */
  readonly check: ClaimCheckItem | null;
}

/** 방향 점검의 차례(핵심 주장이 먼저)에 주장의 근거를 붙이고, 점검에 없는 주장은 뒤에 둔다. */
export function boardRows(claims: readonly ClaimStatus[], items: readonly ClaimCheckItem[]): BoardRow[] {
  const known = new Map(claims.map((c) => [c.id, c]));
  const checked = new Set(items.map((i) => i.claim));
  return [
    ...items.map((i) => {
      const status = known.get(i.claim) ?? null;
      return { id: i.claim, title: i.title ?? status?.title ?? null, status, check: i };
    }),
    ...claims.filter((c) => !checked.has(c.id)).map((c) => ({ id: c.id, title: c.title, status: c, check: null })),
  ];
}

export const BOARD_PICKS = [
  { id: 'ALL', label: '전체' },
  { id: 'PROPOSED', label: '제안 있음' },
  { id: 'AGAINST', label: '반박이나 겹침 있음' },
] as const;
export type BoardPick = (typeof BOARD_PICKS)[number]['id'];

const against = (r: BoardRow) =>
  r.status?.standing === 'REFUTED' ||
  r.status?.standing === 'MIXED' ||
  (r.check !== null && r.check.counts.CONTRADICTS.total + r.check.counts.OVERLAPS.total > 0);

export function pickRows(rows: readonly BoardRow[], pick: BoardPick): readonly BoardRow[] {
  switch (pick) {
    case 'ALL':
      return rows;
    case 'PROPOSED':
      return rows.filter((r) => (r.check?.assessment?.proposal ?? null) !== null);
    case 'AGAINST':
      return rows.filter(against);
  }
}
