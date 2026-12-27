import { CLAIM_STANDING_LABELS, type ClaimStanding } from '@api/harness.ts';

import type { BoardRow } from './claims-board.ts';

const ORDER: readonly ClaimStanding[] = ['SUPPORTED', 'MIXED', 'REFUTED', 'OPEN'];

/** 「주장 한눈에 보기」의 계산(순수 함수, 시험: test/overview-home.test.ts). */

export interface ClaimTile {
  readonly id: string;
  readonly name: string;
  readonly meaning: string;
  readonly standing: ClaimStanding;
  /** 색으로 보이는 상태를 받치는 근거가 모두 독립 검증을 통과했는가. 「아직 모름」은 검증할 것이 없어 true. */
  readonly verified: boolean;
  /** 이 주장에 걸린 질문이 남았다. 상태는 등록된 근거로만 정해져 질문의 내용과 다를 수 있다. */
  readonly pending: boolean;
}

/** 핵심 주장(근거를 따로 세지 않는다)은 뺀다. 쉬운 이름이 없으면 기준 문서의 제목을 뜻으로 보인다. */
export function claimTiles(rows: readonly BoardRow[], pending: ReadonlySet<string> = new Set()): ClaimTile[] {
  return rows.flatMap((r) => {
    const s = r.status;
    if (s === null) {
      return [];
    }
    const name = r.check?.name ?? null;
    return [
      {
        id: r.id,
        name: name?.name ?? '',
        meaning: name === null ? (r.title ?? '') : name.meaning,
        standing: s.standing,
        verified: s.standing === 'OPEN' || (s.support.verified === s.support.total && s.refute.verified === s.refute.total),
        pending: pending.has(r.id),
      },
    ];
  });
}

/** 타일 아래 한 줄: 상태마다 몇 개인지와 검증이 남았는지. */
export function tilesNote(tiles: readonly ClaimTile[]): string {
  const counts = ORDER.map((s) => [CLAIM_STANDING_LABELS[s], tiles.filter((t) => t.standing === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `${label} ${n}`)
    .join(', ');
  const left = tiles.filter((t) => !t.verified).length;
  return left === 0 ? `${counts}.` : `${counts}. 테두리가 점선인 ${left}개는 근거의 독립 검증이 남았습니다.`;
}
