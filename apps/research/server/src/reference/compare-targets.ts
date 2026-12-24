import type { CompareAxis, CompareBasis } from '../api/research.ts';
import type { ComparisonRow, ReferenceRow } from '../db/schema.ts';

/** 무엇을 보고 비교할 수 있나. 분석 중이거나 읽을 것이 없으면 null. */
export function compareBasis(ref: ReferenceRow): CompareBasis | null {
  if (ref.status === 'DONE') {
    return 'FULL_TEXT';
  }
  const failed = ref.status === 'LINK_ONLY' || ref.status === 'FAILED';
  return failed && (ref.summary ?? '').trim() !== '' ? 'ABSTRACT' : null;
}

/** 비교한 적이 없거나, 옛 기록이거나, 비교 기준이 그 뒤에 바뀌었거나, 그 뒤에 원문을 분석한 문헌인가. */
function needsCompare(ref: ReferenceRow, row: ComparisonRow | undefined, axes: readonly CompareAxis[]): boolean {
  if (row === undefined || row.overlap === null) {
    return true;
  }
  const covered = new Set((row.coverage ?? []).map((c) => c.axis));
  return axes.some((a) => !covered.has(a.name)) || (row.basis === 'ABSTRACT' && compareBasis(ref) === 'FULL_TEXT');
}

/** 비교할 문헌. `onlyNew` 를 주면 그 비교 기준으로 이미 비교한 것은 뺀다. */
export function compareTargets(
  refs: readonly ReferenceRow[],
  rows: readonly ComparisonRow[],
  onlyNew: { readonly axes: readonly CompareAxis[] } | null,
): ReferenceRow[] {
  const done = new Map(rows.map((r) => [r.referenceId, r]));
  return refs.filter((r) => compareBasis(r) !== null && (onlyNew === null || needsCompare(r, done.get(r.id), onlyNew.axes)));
}
