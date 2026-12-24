import type { GovernanceEntry } from '../api/harness.ts';
import type { PaperCheckRow, ReferenceRow } from '../db/schema.ts';
import { evidenceDigest } from '../harness/evidence-check.ts';
import { citeKeys, citesNumber, claimNumbers, type Sentence } from './manuscript.ts';
import type { SentenceInput } from './paper-tools.ts';

/** 에이전트가 낸 확인을 서버가 다시 본다. 근거가 검증됐는지, 문헌의 원문이 있는지는 말이 아니라 기록으로 정한다. */
export interface CheckFacts {
  readonly evidence: readonly GovernanceEntry[];
  readonly verified: ReadonlySet<string>;
  readonly references: ReadonlyMap<number, Pick<ReferenceRow, 'id' | 'key' | 'file' | 'title'>>;
}

type Check = Pick<PaperCheckRow, 'digest' | 'kind' | 'ok' | 'evidence' | 'sources' | 'note' | 'request'>;

/** 받아들일 수 없는 답이면 까닭(에이전트가 고쳐 다시 낸다). 없으면 null. */
export function answerProblem(s: Sentence, a: SentenceInput, f: CheckFacts): string | null {
  if (!a.ok) {
    return a.note === '' || a.request === '' ? '문제가 있으면 note에 무엇이 다른지, request에 어떻게 고칠지 적으세요.' : null;
  }
  const numbers = claimNumbers(s.text);
  const cites = citeKeys(s.text).length > 0 || citesNumber(s.text);
  if (a.kind === 'plain' && (numbers.length > 0 || cites)) {
    return '수나 인용이 든 문장은 plain이 될 수 없습니다. 근거를 이으세요.';
  }
  if (a.kind === 'design' && a.note === '') {
    return 'design이면 note에 그렇게 정한 문서의 경로나 결정을 적으세요.';
  }
  if (a.kind === 'result' && a.evidence.length === 0) {
    return 'result이면 evidence에 근거 행렬의 ID를 적거나, 근거가 없으면 ok를 false로 하세요.';
  }
  if (a.kind === 'cited' && a.sources.length === 0) {
    return 'cited이면 sources에 원문을 적거나, 확인할 수 없으면 ok를 false로 하세요.';
  }
  if (a.kind === 'result' && a.note === '') {
    const said = f.evidence
      .filter((e) => a.evidence.includes(e.id))
      .map((e) => `${e.title} ${Object.values(e.fields).join(' ')}`)
      .join(' ');
    const known = new Set(claimNumbers(said).map(Number));
    const lost = numbers.filter((n) => !known.has(Number(n)));
    if (lost.length > 0) {
      return `이은 근거에 없는 수가 있습니다: ${lost.join(', ')}. 어떻게 나온 수인지 note에 적거나 ok를 false로 하세요.`;
    }
  }
  return null;
}

/** 기록할 모양으로 만든다. 근거가 검증되지 않았거나 원문이 없으면 맞다고 해도 문제로 남긴다. */
export function toCheck(s: Sentence, a: SentenceInput, f: CheckFacts): Check {
  const entries = new Map(f.evidence.map((e) => [e.id, e]));
  const ids = [...new Set(a.evidence)];
  const unknown = ids.filter((id) => !entries.has(id));
  const linked = ids.flatMap((id) => {
    const e = entries.get(id);
    return e === undefined ? [] : [{ id, digest: evidenceDigest(e) }];
  });
  const unverified = linked.filter((e) => !f.verified.has(e.digest)).map((e) => e.id);
  const known = a.sources.filter((x) => f.references.has(x.referenceId));
  const noPaper = a.sources.filter((x) => (f.references.get(x.referenceId)?.file ?? null) === null);
  const faults: { note: string; request: string }[] = !a.ok
    ? []
    : [
        ...(unknown.length === 0
          ? []
          : [{ note: `근거 행렬에 없는 항목입니다: ${unknown.join(', ')}`, request: '있는 근거로 잇거나 문장을 뺍니다.' }]),
        ...(unverified.length === 0
          ? []
          : [
              {
                note: `아직 검증되지 않은 근거입니다: ${unverified.join(', ')}`,
                request: '근거를 먼저 검증받거나, 확정된 것처럼 쓰지 않게 문장을 고칩니다.',
              },
            ]),
        ...(noPaper.length === 0
          ? []
          : [
              {
                note: `서재에 원문이 없는 문헌입니다: ${noPaper.map((x) => f.references.get(x.referenceId)?.title ?? x.referenceId).join(', ')}`,
                request: '서재에 PDF를 추가하거나, 원문을 확인한 문헌으로 바꿉니다.',
              },
            ]),
      ];
  return {
    digest: s.digest,
    kind: a.kind,
    ok: a.ok && faults.length === 0,
    evidence: linked,
    sources: known,
    note: [...faults.map((x) => x.note), a.note].filter((t) => t !== '').join(' '),
    request: [...faults.map((x) => x.request), a.request].filter((t) => t !== '').join(' '),
  };
}
