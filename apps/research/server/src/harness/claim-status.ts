import { type ClaimStatus, type GovernanceEntry, type GovernanceView, RETIRED_STATE } from '../api/harness.ts';
import { evidenceDigest } from './evidence-check.ts';
import { confirmedCriteria, idList } from './goal.ts';

/** 주장을 시험한 실험 하나(에이전트가 맡아 돌린 것과 직접 실행한 것을 함께 센다). */
export interface ClaimTrial {
  readonly claims: readonly string[];
  readonly judge: boolean;
}

const live = (e: GovernanceEntry) => !(e.fields['상태'] ?? '').startsWith(RETIRED_STATE);

/**
 * 주장마다 근거가 어느 쪽이고 어디까지 검증됐는가. 숫자와 상태는 기준 문서와 플랫폼 기록에서만 만든다(순수 계산).
 * `verified` 는 플랫폼이 검증한 항목의 지문이다. 문서에만 「검증됨」이라고 적힌 항목은 따로 센다.
 */
export function claimStatuses(snap: GovernanceView, verified: ReadonlySet<string>, trials: readonly ClaimTrial[]): ClaimStatus[] {
  const evidence = snap.evidence.filter(live).map((e) => ({
    claims: idList(e.fields['주장']),
    direction: e.fields['방향'] ?? '',
    checked: verified.has(evidenceDigest(e)) ? 'platform' : (e.fields['검증'] ?? '').startsWith('검증됨') ? 'document' : 'none',
  }));
  return snap.charter
    .filter((c) => live(c) && c.id !== 'CC')
    .map((c) => {
      const mine = evidence.filter((e) => e.claims.includes(c.id));
      const count = (direction: string) => {
        const list = mine.filter((e) => e.direction === direction);
        return { total: list.length, verified: list.filter((e) => e.checked === 'platform').length };
      };
      const [support, refute] = [count('지지'), count('반박')];
      const tried = trials.filter((t) => t.claims.includes(c.id));
      return {
        id: c.id,
        title: c.title,
        standing: support.total > 0 && refute.total > 0 ? 'MIXED' : support.total > 0 ? 'SUPPORTED' : refute.total > 0 ? 'REFUTED' : 'OPEN',
        support,
        refute,
        open: mine.length - support.total - refute.total,
        documentOnly: mine.filter((e) => e.checked === 'document').length,
        criteria: confirmedCriteria(snap, c.id),
        trials: tried.length,
        judged: tried.filter((t) => t.judge).length,
      };
    });
}
