import { createHash } from 'node:crypto';

import type { GovernanceEntry } from '../api/harness.ts';
import { type PaperView, SENTENCE_STATES, type SentenceState, type SentenceView } from '../api/paper.ts';
import type { PaperAcceptRow, PaperCheckRow, PaperPassRow, PaperVersionRow } from '../db/schema.ts';
import { evidenceDigest } from '../harness/evidence-check.ts';
import type { Sentence } from './manuscript.ts';

/** 원고의 지금 상태를 기록에서 계산한다. 저장해 둔 상태가 아니라 지금의 근거와 견준다. */
export interface PaperFacts {
  readonly places: readonly string[];
  readonly files: readonly string[];
  readonly digest: string;
  readonly sentences: readonly Sentence[];
  readonly leftOut: readonly string[];
  /** 연구 저장소 main 의 근거 행렬. */
  readonly evidence: readonly GovernanceEntry[];
  /** 플랫폼이 검증한 항목의 지문. */
  readonly verified: ReadonlySet<string>;
  /** 서재의 문헌(번호와 제목). */
  readonly references: ReadonlyMap<number, string>;
  readonly checks: readonly PaperCheckRow[];
  readonly accepts: readonly PaperAcceptRow[];
  readonly traces: readonly PaperPassRow[];
  readonly reviews: readonly PaperPassRow[];
  readonly versions: readonly PaperVersionRow[];
}

export const evidenceKey = (id: string) => `evidence:${id}`;

/** 넘길 때 본 근거의 지문. 근거가 바뀌면 넘긴 것도 다시 본다. */
export function acceptBasis(ids: readonly string[], evidence: readonly GovernanceEntry[]): string {
  const now = new Map(evidence.map((e) => [e.id, evidenceDigest(e)]));
  return createHash('sha256')
    .update(JSON.stringify([...ids].sort().map((id) => [id, now.get(id) ?? null])))
    .digest('hex')
    .slice(0, 24);
}

/** 확인할 때 이은 근거와 문헌이 그대로 있는가. */
function unchanged(c: PaperCheckRow, f: PaperFacts, now: ReadonlyMap<string, string>): boolean {
  return c.evidence.every((e) => now.get(e.id) === e.digest) && c.sources.every((s) => f.references.has(s.referenceId));
}

export function sentenceViews(f: PaperFacts): SentenceView[] {
  const now = new Map(f.evidence.map((e) => [e.id, evidenceDigest(e)]));
  const checks = new Map(f.checks.map((c) => [c.digest, c]));
  const accepts = new Map(f.accepts.map((a) => [a.key, a]));
  return f.sentences.map((s) => {
    const c = checks.get(s.digest);
    const ids = (c?.evidence ?? []).map((e) => e.id);
    const a = accepts.get(s.digest);
    const accepted = a !== undefined && a.basis === acceptBasis(ids, f.evidence) ? a.reason : null;
    const waiting = (c?.evidence ?? []).filter((e) => !f.verified.has(e.digest)).map((e) => e.id);
    const base: SentenceState =
      c === undefined ? 'UNCHECKED' : !unchanged(c, f, now) ? 'STALE' : !c.ok ? 'PROBLEM' : waiting.length > 0 ? 'UNVERIFIED' : 'OK';
    return {
      ...s,
      state: accepted !== null && base !== 'OK' ? 'ACCEPTED' : base,
      kind: c?.kind ?? null,
      evidence: ids,
      sources: (c?.sources ?? []).map((x) => ({ ...x, title: f.references.get(x.referenceId) ?? '서재에 없는 문헌' })),
      note: [base === 'UNVERIFIED' ? `아직 검증되지 않은 근거입니다: ${waiting.join(', ')}` : '', c?.note ?? '']
        .filter((t) => t !== '')
        .join('\n'),
      request: base === 'UNVERIFIED' ? '근거를 먼저 검증받거나, 확정된 것처럼 쓰지 않게 문장을 고칩니다.' : (c?.request ?? ''),
      accepted,
    };
  });
}

export function paperView(f: PaperFacts): PaperView {
  const sentences = sentenceViews(f);
  const counts = Object.fromEntries(SENTENCE_STATES.map((k) => [k, sentences.filter((s) => s.state === k).length])) as Record<
    SentenceState,
    number
  >;
  const linked = new Set(sentences.flatMap((s) => s.evidence));
  const accepts = new Map(f.accepts.map((a) => [a.key, a]));
  const missing =
    sentences.length === 0
      ? []
      : f.evidence
          .filter((e) => e.fields['방향'] === '반박' && f.verified.has(evidenceDigest(e)) && !linked.has(e.id))
          .map((e) => {
            const a = accepts.get(evidenceKey(e.id));
            return { id: e.id, title: e.title, accepted: a?.basis === acceptBasis([e.id], f.evidence) ? a.reason : null };
          });
  const trace = f.traces[0];
  const review = f.reviews[0];
  const pass = (p: PaperPassRow) => ({
    id: p.id,
    state: p.state,
    at: p.createdAt.getTime(),
    endedAt: p.endedAt?.getTime() ?? null,
    current: p.digest === f.digest,
  });
  return {
    places: f.places,
    files: f.files,
    digest: f.digest,
    sentences,
    leftOut: f.leftOut,
    counts,
    missing,
    trace: trace === undefined ? null : { ...pass(trace), result: trace.trace },
    review: review === undefined ? null : { ...pass(review), result: review.review },
    versions: f.versions.map((v) => ({
      id: v.id,
      no: v.no,
      label: v.label,
      sha: v.sha,
      files: v.files,
      at: v.createdAt.getTime(),
      current: v.digest === f.digest,
    })),
    blockers: blockers(
      sentences.length,
      counts,
      missing.filter((m) => m.accepted === null).map((m) => m.id),
      f.reviews.some((r) => r.state === 'DONE' && r.digest === f.digest),
    ),
  };
}

function blockers(total: number, counts: Readonly<Record<SentenceState, number>>, missing: readonly string[], reviewed: boolean): string[] {
  if (total === 0) {
    return ['원고에 문장이 없습니다.'];
  }
  return [
    counts.PROBLEM > 0 ? `근거가 없거나 맞지 않는 문장이 ${counts.PROBLEM}개 있습니다.` : '',
    counts.STALE > 0 ? `확인한 뒤 근거가 바뀐 문장이 ${counts.STALE}개 있습니다.` : '',
    counts.UNVERIFIED > 0 ? `아직 검증되지 않은 근거를 쓴 문장이 ${counts.UNVERIFIED}개 있습니다.` : '',
    counts.UNCHECKED > 0 ? `아직 확인하지 않은 문장이 ${counts.UNCHECKED}개 있습니다.` : '',
    missing.length > 0 ? `검증된 반박 근거를 원고가 다루지 않습니다: ${missing.join(', ')}` : '',
    reviewed ? '' : '지금 원고로 모의 심사를 하지 않았습니다.',
  ].filter((l) => l !== '');
}
