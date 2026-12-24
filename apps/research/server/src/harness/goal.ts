import type { ApprovalKind, GovernanceEntry, GovernanceView } from '../api/harness.ts';
import { knownIds } from './snapshot.ts';

/** 작업과 실험이 처음 정한 목표에 묶여 있는지 본다. 순수 계산이다(시험: harness-goal.test.ts). */

/** 닫힌 범위에 작업을 맡겨도 되는 승인. 핵심 주장이나 범위를 바꾸기로 한 결정만이다. */
const OPENS_CLOSED: readonly ApprovalKind[] = ['charter', 'scope', 'decision'];

const isCharterId = (id: string) => id === 'CC' || /^H\d/.test(id);

/** `H1, H2` 꼴의 칸에서 ID 를 뽑는다. */
export function idList(field: string | undefined): string[] {
  return (field ?? '').match(/[A-Z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*/g) ?? [];
}

/** 상태 칸의 앞말(`확정(2026-12-22 승인)` 처럼 뒤에 날짜가 붙는다). */
const stateIs = (e: GovernanceEntry, word: string) => (e.fields['상태'] ?? '').startsWith(word);

/** 이 ID 에 새 작업을 맡기지 못하는 이유. 맡겨도 되면 null. */
function closedReason(snap: GovernanceView, id: string): string | null {
  const claim = snap.charter.find((e) => e.id === id);
  if (claim !== undefined && stateIs(claim, '폐지')) {
    return `${id}는 폐지한 주장입니다`;
  }
  const scope = snap.scope.find((e) => e.id === id);
  if (scope === undefined) {
    return null;
  }
  if (scope.fields['분류'] === '후속') {
    return `${id}는 후속으로 미룬 범위입니다`;
  }
  const shut = ['보류', '기각'].find((s) => stateIs(scope, s));
  return shut === undefined ? null : `${id}는 ${shut}한 범위입니다`;
}

/** 작업이 잇는 ID 를 확인한다(R1, R7). 문제가 있으면 Manager 에게 돌려줄 글, 없으면 null. */
export function claimsProblem(snap: GovernanceView, claims: readonly string[], approval: ApprovalKind | null): string | null {
  const known = knownIds(snap);
  const unknown = claims.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    return `잇는 주장이나 범위 ID가 기준 문서에 없습니다: ${unknown.join(', ')}. charter의 H, scope의 SC를 쓰세요(R1).`;
  }
  if (!claims.some((id) => [...snap.charter, ...snap.scope].some((e) => e.id === id))) {
    return '하위 주장(H)이나 범위 항목(SC)을 하나는 이어야 합니다(R1).';
  }
  if (approval !== null && OPENS_CLOSED.includes(approval)) {
    return null;
  }
  const closed = claims.map((id) => closedReason(snap, id)).filter((r) => r !== null);
  return closed.length === 0
    ? null
    : `${closed.join(', ')}. 다시 열려면 request_approval로 승인을 받아 approvalId에 넣고, 지금 할 일이 아니면 note_followup으로 남기세요(R7).`;
}

/** 작업이 받치는 주장. 범위 항목은 그 항목이 적은 주장으로 바꾼다. */
export function targetClaims(snap: GovernanceView, ids: readonly string[]): string[] {
  const out = ids.flatMap((id) => {
    const scope = snap.scope.find((e) => e.id === id);
    return scope === undefined ? [id] : idList(scope.fields['주장']);
  });
  return [...new Set(out.filter(isCharterId))];
}

/** 그 주장의 확정된 판정 기준. 모든 주장에 걸리는 공통 기준(`주장: 전체`)은 판정선이 아니라 뺀다. */
export function confirmedCriteria(snap: GovernanceView, claim: string): string[] {
  return snap.criteria.filter((e) => stateIs(e, '확정') && idList(e.fields['주장']).includes(claim)).map((e) => e.id);
}

/** 판정용 실험을 시작해도 되는가(R3). `criteria` 는 이 실험을 판정할 기준, `missing` 은 기준이 없는 주장이다. */
export function judgeCriteria(
  snap: GovernanceView,
  ids: readonly string[],
): { readonly claims: string[]; readonly criteria: string[]; readonly missing: string[] } {
  const claims = targetClaims(snap, ids);
  const found = claims.map((id) => ({ id, criteria: confirmedCriteria(snap, id) }));
  return {
    claims,
    criteria: [...new Set(found.flatMap((f) => f.criteria))],
    missing: found.filter((f) => f.criteria.length === 0).map((f) => f.id),
  };
}
