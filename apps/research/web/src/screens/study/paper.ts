import { type PaperView, SENTENCE_STATES, type SentenceState, type SentenceView } from '@api/paper.ts';

/** 원고 화면의 계산(시험: test/paper.test.ts). */

/** 사람이나 에이전트가 처리해야 하는 상태. */
export const OPEN_STATES: readonly SentenceState[] = ['PROBLEM', 'STALE', 'UNVERIFIED', 'UNCHECKED'];

export const STATE_TONE: Readonly<Record<SentenceState, string>> = {
  OK: 'ok',
  ACCEPTED: 'gray',
  PROBLEM: 'err',
  STALE: 'wait',
  UNVERIFIED: 'wait',
  UNCHECKED: 'gray',
};

/** 화면의 필터: 상태 하나, 처리할 것, 전체. */
export type Filter = SentenceState | 'OPEN' | 'ALL';

export function filtered(all: readonly SentenceView[], filter: Filter): SentenceView[] {
  return all.filter((s) => filter === 'ALL' || (filter === 'OPEN' ? OPEN_STATES.includes(s.state) : s.state === filter));
}

export interface PaperSection {
  readonly key: string;
  readonly title: string;
  readonly path: string;
  readonly sentences: readonly SentenceView[];
}

/** 파일과 절이 이어지는 동안 한 묶음. 원고의 차례를 지킨다. */
export function paperSections(all: readonly SentenceView[]): PaperSection[] {
  const out: { key: string; title: string; path: string; sentences: SentenceView[] }[] = [];
  for (const s of all) {
    const last = out.at(-1);
    if (last !== undefined && last.path === s.path && last.title === s.section) {
      last.sentences.push(s);
    } else {
      out.push({ key: `${s.path}:${s.line}:${out.length}`, title: s.section, path: s.path, sentences: [s] });
    }
  }
  return out;
}

export function paperSummary(v: Pick<PaperView, 'sentences' | 'counts'>): string {
  const total = v.sentences.length;
  const settled = v.counts.OK + v.counts.ACCEPTED;
  return settled === total
    ? `문장 ${total}개의 근거를 모두 확인했습니다.`
    : `문장 ${total}개 가운데 ${settled}개의 근거를 확인했습니다. ${total - settled}개가 남았습니다.`;
}

/** 「빠뜨린 내용」의 수: 넘기지 않은 반박 근거와 점검이 찾은 것. */
export function omissionCount(v: Pick<PaperView, 'missing' | 'trace'>): number {
  return v.missing.filter((m) => m.accepted === null).length + (v.trace?.result?.omissions.length ?? 0);
}

/** 절의 머리에 적는 상태별 문장 수. 급한 상태부터, 없는 것은 뺀다. */
export function stateCounts(sentences: readonly SentenceView[]): { readonly state: SentenceState; readonly n: number }[] {
  return SENTENCE_STATES.map((state) => ({ state, n: sentences.filter((s) => s.state === state).length })).filter((x) => x.n > 0);
}
