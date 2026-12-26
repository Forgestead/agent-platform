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

export interface PaperStep {
  readonly text: string;
  /** 단추가 하는 일. 기다리기만 하면 되면 null. */
  readonly act: 'trace' | 'review' | 'freeze' | 'sentences' | 'omissions' | null;
  /** `sentences` 일 때 보일 문장의 상태. */
  readonly show?: SentenceState;
}

/** 투고본까지 지금 할 일 하나. 사람이 고칠 것을 먼저, 다시 확인하기를 그다음에 둔다. */
export function paperStep(v: Pick<PaperView, 'counts' | 'missing' | 'trace' | 'review' | 'blockers' | 'versions'>): PaperStep {
  const again = v.counts.STALE + v.counts.UNCHECKED;
  const missing = v.missing.filter((m) => m.accepted === null).length;
  if (v.trace?.state === 'RUNNING') {
    return { text: '근거를 확인하고 있습니다. 끝나면 수정할 문장을 알려 드립니다.', act: null };
  }
  if (v.counts.PROBLEM > 0) {
    return { text: `근거가 없거나 맞지 않는 문장 ${v.counts.PROBLEM}개를 확인해 주세요.`, act: 'sentences', show: 'PROBLEM' };
  }
  if (missing > 0) {
    return { text: `원고에 없는 반대 근거 ${missing}개를 다룰지 정해 주세요.`, act: 'omissions' };
  }
  if (again > 0) {
    return { text: `확인하지 않았거나 근거가 바뀐 문장 ${again}개가 있습니다. 근거 확인을 다시 실행해 주세요.`, act: 'trace' };
  }
  if (v.counts.UNVERIFIED > 0) {
    return {
      text: `검증 전인 근거를 쓴 문장 ${v.counts.UNVERIFIED}개가 있습니다. 근거를 검증하거나 직접 확인해 주세요.`,
      act: 'sentences',
      show: 'UNVERIFIED',
    };
  }
  if (v.review?.state === 'RUNNING') {
    return { text: '모의 심사를 하고 있습니다.', act: null };
  }
  if (v.blockers.length > 0) {
    return { text: '지금 원고로 모의 심사를 받아 보세요.', act: 'review' };
  }
  return v.versions.some((x) => x.current)
    ? { text: '지금 원고를 투고본으로 확정했습니다. 투고 탭에서 이어서 진행하세요.', act: null }
    : { text: '원고를 직접 읽은 뒤 투고본으로 확정하세요.', act: 'freeze' };
}
