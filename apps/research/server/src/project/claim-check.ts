import { STANCES, STANDING_NEEDS } from '../api/research.ts';
import type { ClaimCheckItem, ClaimCheckView } from '../api/views.ts';
import type { ComparisonRow, ProjectRow, ReferenceRow } from '../db/schema.ts';
import type { ClaimRef } from '../jobs/prompts.ts';
import { checkedComparison, countPapers } from '../record/evidence.ts';

/**
 * 「방향 점검」 카드 한 장. 주장마다의 편수는 비교 기록에서 지금 세고(Claude 를 부르지 않는다), 판단과 제안은 마지막 점검의 것을
 * 붙인다. 기준 문서가 있으면 그 주장만, 없으면 비교에 적힌 이름대로 모은다.
 */
export function buildClaimCheck(d: {
  readonly project: ProjectRow;
  readonly claims: readonly ClaimRef[];
  readonly references: readonly ReferenceRow[];
  readonly comparisons: readonly ComparisonRow[];
}): ClaimCheckView {
  const refs = new Map(d.references.map((r) => [r.id, r]));
  const papers = d.comparisons.flatMap((row) => {
    const ref = refs.get(row.referenceId);
    return ref === undefined ? [] : [checkedComparison(row, ref, d.project.root).evidence];
  });
  const last = d.project.claimCheck;
  const named = [...papers.flat().flatMap((e) => (e.claim === null ? [] : [e.claim])), ...(last?.items ?? []).map((i) => i.claim)];
  const claims: readonly { readonly id: string; readonly title: string | null }[] =
    d.claims.length > 0 ? d.claims : [...new Set(named)].map((id) => ({ id, title: null }));

  const items = claims.map(({ id, title }): ClaimCheckItem => {
    const found = last?.items.find((i) => i.claim === id);
    const counts = Object.fromEntries(STANCES.map((s) => [s, countPapers(papers, id, s)])) as ClaimCheckItem['counts'];
    const need = found === undefined ? null : STANDING_NEEDS[found.standing];
    return {
      claim: id,
      title,
      name: last?.names?.[id] ?? (found?.name === undefined ? null : { name: found.name, meaning: found.meaning ?? '' }),
      counts,
      assessment:
        found === undefined
          ? null
          : {
              standing: found.standing,
              unfounded: need !== null && counts[need].confirmed === 0,
              summary: found.summary,
              proposal: found.proposal,
              papers: found.referenceIds.flatMap((r) => {
                const ref = refs.get(r);
                return ref === undefined ? [] : [{ id: ref.id, title: ref.title }];
              }),
            },
    };
  });
  const changed = Math.max(0, ...d.comparisons.map((c) => Math.max(c.createdAt.getTime(), c.verifiedAt?.getTime() ?? 0)));
  return {
    items,
    asks: last?.asks ?? [],
    compared: d.comparisons.length,
    checkedAt: last?.checkedAt ?? null,
    stale: last !== null && changed > last.checkedAt,
    team: d.claims.length > 0,
  };
}
