import { statSync } from 'node:fs';

import { type CheckState, type Evidence, OVERLAP_ALERT, type Stance } from '../api/research.ts';
import type { ComparisonRow, ReferenceRow } from '../db/schema.ts';
import { insideRoot } from '../project/paths.ts';

/** 비교에서 남긴 근거와 그 원문 검증의 상태. 화면, 문헌 조회, 검증할 것 고르기가 모두 여기를 지난다. */

export type EvidenceInput = Pick<Evidence, 'stance' | 'claim' | 'point' | 'quote' | 'page'>;

export type CheckedEvidence = Evidence & { readonly state: CheckState };

export interface CheckedComparison {
  readonly evidence: readonly CheckedEvidence[];
  /** 검증이 고쳤으면 고친 값. */
  readonly overlap: number | null;
  /** 검증하지 않아도 되는 낮은 겹침이면 null. */
  readonly overlapState: CheckState | null;
  /** 지금 검증할 것. 없으면(모두 봤거나 원문이 없으면) null. */
  readonly todo: VerifyTodo | null;
}

export interface VerifyTodo {
  readonly evidence: readonly Evidence[];
  /** 겹침 정도도 볼 것인가. */
  readonly overlap: boolean;
  readonly source: string;
}

/** 근거 목록. 0.22.0 전 기록은 뒷받침하는 점의 글만 있어 주장과 원문 문장이 비어 있다(검증이 채운다). */
export function evidenceOf(row: Pick<ComparisonRow, 'evidence' | 'supports'>): readonly Evidence[] {
  return (
    row.evidence ?? numbered((row.supports ?? []).map((point) => ({ stance: 'SUPPORTS', claim: null, point, quote: null, page: null })))
  );
}

export function numbered(items: readonly EvidenceInput[]): Evidence[] {
  return items.map((e, i) => ({ ...e, id: `E${i + 1}`, verdict: null, correction: null }));
}

const key = (e: Evidence) => JSON.stringify([e.stance, e.claim, e.point, e.quote, e.page]);

/**
 * 다시 비교할 때 말없이 버리면 안 되는 판단: 원문과 견줘 본 것. 「근거 아님」으로 가린 것도 넣는다. 빠지면 같은 해석이 새 판단으로
 * 되살아나 검증마다 결과가 흔들린다. 남길지 뺄지는 비교하는 쪽이
 * 하나씩 정한다(주장의 문장이 그사이 바뀌었으면 맞던 판단도 빼야 한다). `claims` 가 비면 기준 문서가 없는 것이다.
 */
export function settledEvidence(checked: CheckedComparison, claims: readonly string[]): readonly Evidence[] {
  return checked.evidence
    .filter((e) => e.verdict !== null && e.state === e.verdict)
    .filter((e) => e.claim !== null && (claims.length === 0 || claims.includes(e.claim)))
    .map(({ state: _, ...e }) => e);
}

/** 새 판단 뒤에 남기기로 한 앞 판단을 붙이고 번호를 새로 매긴다. */
export function keepSettled(fresh: readonly Evidence[], kept: readonly Evidence[]): Evidence[] {
  const again = new Set(fresh.map(key));
  return [...fresh, ...kept.filter((e) => !again.has(key(e)))].map((e, i) => ({ ...e, id: `E${i + 1}` }));
}

/** 다시 비교해도 판단이 그대로면 앞 검증을 이어 쓴다(같은 것을 두 번 검증하지 않는다). */
export function carryChecks(before: readonly Evidence[], after: readonly Evidence[]): Evidence[] {
  const checked = new Map(before.filter((e) => e.verdict !== null).map((e) => [key(e), e]));
  return after.map((e) => {
    const old = checked.get(key(e));
    return old === undefined
      ? e
      : {
          ...e,
          verdict: old.verdict,
          correction: old.correction,
          ...(old.correctedStance === undefined ? {} : { correctedStance: old.correctedStance }),
        };
  });
}

/** PDF 가 바뀌었는지 아는 표시(크기와 수정 시각). 파일이 없거나 폴더 밖이면 null. */
export function sourceStamp(root: string, file: string | null): string | null {
  const path = file === null ? null : insideRoot(root, file);
  const stat = path === null ? undefined : statSync(path, { throwIfNoEntry: false });
  return stat?.isFile() === true ? `${stat.size}-${Math.trunc(stat.mtimeMs)}` : null;
}

export function checkedComparison(row: ComparisonRow, ref: Pick<ReferenceRow, 'file'>, root: string): CheckedComparison {
  const source = sourceStamp(root, ref.file);
  // PDF 가 바뀌었으면 앞 검증은 다른 원문을 본 것이다
  const stale = source !== null && row.verifiedSource !== null && row.verifiedSource !== source;
  const unseen: CheckState = source === null ? 'NO_SOURCE' : 'PENDING';
  const evidence = evidenceOf(row).map((e) => ({ ...e, state: stale ? unseen : (e.verdict ?? unseen) }));
  const check = stale ? null : row.overlapCheck;
  const high = (row.overlap ?? 0) >= OVERLAP_ALERT;
  const waiting = evidence.filter((e) => e.state === 'PENDING');
  const needsOverlap = row.overlap !== null && check === null;
  return {
    evidence,
    overlap: check?.overlap ?? row.overlap,
    overlapState: check?.verdict ?? (high ? unseen : null),
    todo: source !== null && (waiting.length > 0 || (needsOverlap && high)) ? { evidence: waiting, overlap: needsOverlap, source } : null,
  };
}

/** 지금 믿는 뜻. 해석이 다르면 검증이 고친 뜻이고, 근거가 되지 않으면 null. */
export function readStance(e: CheckedEvidence): Stance | null {
  if (e.state !== 'DIFFERS') {
    return e.stance;
  }
  return e.correctedStance === undefined || e.correctedStance === 'NONE' ? null : e.correctedStance;
}

/** 그 주장에 그 뜻을 갖는 논문의 편수. `confirmed` 는 원문을 확인한 것(고친 해석도 원문을 본 것이다). */
export function countPapers(
  papers: readonly (readonly CheckedEvidence[])[],
  claim: string,
  stance: Stance,
): { readonly total: number; readonly confirmed: number } {
  const hits = papers.map((evidence) => evidence.filter((e) => e.claim === claim && readStance(e) === stance)).filter((h) => h.length > 0);
  return { total: hits.length, confirmed: hits.filter((h) => h.some((e) => e.verdict !== null && e.state === e.verdict)).length };
}
