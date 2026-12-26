/** 연구 지도에서 우리 근거의 글(순수 함수, 시험: test/claim-status.test.ts). */
import { type CheckTone, type ClaimStatus, type EvidenceCount, type GovernanceView, RETIRED_STATE } from '@api/harness.ts';

/** 핵심 질문. 화면 위의 연구 질문과 같으면 핵심 주장의 문장을 대신 쓴다. */
export function coreOf(g: Pick<GovernanceView, 'charter'>, question: string | null): string {
  const cc = g.charter.find((e) => e.id === 'CC' && !(e.fields['상태'] ?? '').startsWith(RETIRED_STATE));
  const asked = cc?.fields['질문'] ?? '';
  return asked !== '' && asked !== question ? asked : (cc?.fields['문장'] ?? (asked || (cc?.title ?? '')));
}

export interface ClaimNote {
  readonly text: string;
  /** 사람이나 에이전트가 채워야 하는 것. */
  readonly warn: boolean;
}

export function claimNotes(c: ClaimStatus): ClaimNote[] {
  const side = (label: string, n: EvidenceCount): ClaimNote[] =>
    n.total === 0 ? [] : [{ text: `${label} ${n.total}개(검증 ${n.verified}개)`, warn: n.verified < n.total }];
  const none = c.support.total + c.refute.total + c.open === 0;
  return [
    ...side('뒷받침', c.support),
    ...side('반대', c.refute),
    ...(c.open === 0 ? [] : [{ text: `판단하기 어려운 근거 ${c.open}개`, warn: false }]),
    ...(none ? [{ text: '근거 없음', warn: true }] : []),
    ...(c.documentOnly === 0 ? [] : [{ text: `문서에만 검증됨으로 표시된 근거 ${c.documentOnly}개`, warn: true }]),
    ...(c.criteria.length === 0 ? [{ text: '판정 기준 미정', warn: true }] : []),
    ...(c.trials === 0 ? [] : [{ text: `실험 ${c.trials}번(판정용 ${c.judged}번)`, warn: false }]),
  ];
}

/** 검증을 모두 통과한 근거가 있어야 색으로 확정한다. */
export function claimTone(c: ClaimStatus): CheckTone {
  if (c.standing === 'OPEN') {
    return 'plain';
  }
  const verified = c.support.verified === c.support.total && c.refute.verified === c.refute.total;
  return !verified || c.standing === 'MIXED' ? 'wait' : c.standing === 'SUPPORTED' ? 'ok' : 'bad';
}
