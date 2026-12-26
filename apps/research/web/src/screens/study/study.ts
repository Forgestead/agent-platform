import type { AttemptsView, AttemptView, JournalEntry, JournalKind, MapClaim, MonthSummary } from '@api/study.ts';

/** 연구 지도, 연구 일지, 실험 시도, 원고 화면의 계산(시험: test/study.test.ts). */

export const STUDY_VIEWS = [
  { id: 'map', label: '연구 지도' },
  { id: 'journal', label: '연구 일지' },
  { id: 'attempts', label: '실험 시도' },
  { id: 'paper', label: '원고' },
  { id: 'submit', label: '투고' },
] as const;
export type StudyViewId = (typeof STUDY_VIEWS)[number]['id'];

export function studyView(q: URLSearchParams): StudyViewId | null {
  return STUDY_VIEWS.find((v) => v.id === q.get('view'))?.id ?? null;
}

/** `2026-12` 를 `2026년 12월` 로. */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-');
  return `${y}년 ${Number(m)}월`;
}

export interface JournalDay {
  readonly key: string;
  readonly at: number;
  readonly entries: readonly JournalEntry[];
}

/** 같은 날 같은 실험을 되풀이한 것은 한 줄로 줄인다. 실험이 많은 날에 결정과 주장의 변화가 묻히지 않게. */
function foldRuns(list: readonly JournalEntry[]): JournalEntry[] {
  const same = (a: JournalEntry, b: JournalEntry) => a.runId !== null && b.runId !== null && a.title === b.title;
  return list.flatMap((e, i) => {
    const all = list.filter((x) => same(x, e));
    if (all.length < 2) {
      return [e];
    }
    if (list.findIndex((x) => same(x, e)) !== i) {
      return [];
    }
    const bad = all.filter((x) => x.tone === 'bad').length;
    return [
      {
        ...e,
        detail: `${all.length}번 실행${bad === 0 ? '' : `, 실패하거나 중단 ${bad}번`}`,
        tone: bad === all.length ? 'bad' : 'plain',
        claims: [...new Set(all.flatMap((x) => x.claims))].sort(),
        runId: null,
      },
    ];
  });
}

/** 날마다 묶는다(이 기기의 시각). `kind` 를 주면 그 종류만, 되풀이한 실험도 하나씩. 받은 순서(최근 것부터)를 지킨다. */
export function journalDays(entries: readonly JournalEntry[], kind: JournalKind | null): JournalDay[] {
  const days = new Map<string, JournalEntry[]>();
  for (const e of entries.filter((x) => kind === null || x.kind === kind)) {
    const key = new Date(e.at).toDateString();
    days.set(key, [...(days.get(key) ?? []), e]);
  }
  return [...days.entries()].map(([key, list]) => ({ key, at: list[0]?.at ?? 0, entries: kind === null ? foldRuns(list) : list }));
}

/** 하루에 발견이 이보다 많으면 접는다. */
export const FINDINGS_OPEN = 3;

/** 발견이 많은 날은 발견만 따로 떼어 접는다. 결정, 원고 점검 같은 다른 기록이 그 사이에 묻히지 않게. 종류로 거를 때는 부르지 않는다. */
export function splitFindings(entries: readonly JournalEntry[]): {
  readonly rest: readonly JournalEntry[];
  readonly folded: readonly JournalEntry[];
} {
  const folded = entries.filter((e) => e.kind === 'finding');
  return folded.length <= FINDINGS_OPEN ? { rest: entries, folded: [] } : { rest: entries.filter((e) => e.kind !== 'finding'), folded };
}

export function kindCount(entries: readonly JournalEntry[], kind: JournalKind): number {
  return entries.filter((e) => e.kind === kind).length;
}

/** 일지 한 줄이 여는 주소. 열 것이 없으면 null. */
export function entryHref(e: Pick<JournalEntry, 'kind' | 'taskId' | 'runId' | 'experimentId'>): string | null {
  return e.taskId !== null
    ? `/?task=${e.taskId}`
    : e.runId !== null
      ? `/experiments?run=${e.runId}`
      : e.experimentId !== null
        ? `/experiments?id=${e.experimentId}`
        : e.kind === 'paper'
          ? '/?view=paper'
          : null;
}

/** 달 요약의 숫자. 0 인 것도 보인다(하지 않은 것도 알아야 한다). */
export function monthNumbers(s: MonthSummary): { readonly label: string; readonly value: string; readonly note: string }[] {
  return [
    {
      label: '검증 통과한 작업',
      value: `${s.tasks.verified}건`,
      note: s.tasks.dropped === 0 ? '' : `중단하거나 실패 ${s.tasks.dropped}건`,
    },
    { label: '완료한 실험', value: `${s.experiments.done}번`, note: s.experiments.failed === 0 ? '' : `실패 ${s.experiments.failed}번` },
    { label: '결정', value: `${s.decisions}건`, note: '' },
    { label: '새 문헌', value: `${s.papers}편`, note: '' },
    { label: '발견', value: `${s.findings}건`, note: '' },
  ];
}

export function paperText(p: MapClaim['papers']): string {
  const parts = [
    [p.support, '뒷받침'],
    [p.refute, '어긋남'],
    [p.overlap, '겹침'],
  ] as const;
  const some = parts.filter(([n]) => n > 0).map(([n, label]) => `${label} ${n}편`);
  return some.length === 0 ? '없음' : some.join(', ');
}

// ── 실험 시도

/** 시도 사이의 간격(px). 시각이 아니라 차례로 놓는다: 몰아서 한 날에도 점이 겹치지 않고, 쉰 기간이 자리를 차지하지 않는다. */
export const STEP = 26;

export interface AttemptRow {
  readonly id: string;
  readonly title: string;
  /** 이 줄에 놓는 시도. `x` 는 몇 번째 시도인가. */
  readonly dots: readonly { readonly x: number; readonly a: AttemptView }[];
}

/** 주장마다 한 줄. 여러 주장에 걸친 시도는 줄마다 놓고, 어느 주장에도 잇지 않은 것은 마지막 줄에 모은다. */
export function attemptRows(d: AttemptsView): AttemptRow[] {
  const placed = d.items.map((a, x) => ({ x, a }));
  const known = new Set(d.claims.map((c) => c.id));
  const loose = placed.filter(({ a }) => !a.claims.some((id) => known.has(id)));
  return [
    ...d.claims.map((c) => ({ id: c.id, title: c.title, dots: placed.filter(({ a }) => a.claims.includes(c.id)) })),
    ...(loose.length === 0 ? [] : [{ id: '그 밖', title: '주장에 연결하지 않은 시도', dots: loose }]),
  ];
}

/** 날짜 눈금: 날이 바뀐 자리에만, 글자가 겹치지 않을 만큼 띄워. */
export function dayTicks(items: readonly AttemptView[], gap = 3): { readonly x: number; readonly at: number }[] {
  const out: { x: number; at: number }[] = [];
  items.forEach((a, x) => {
    const before = items[x - 1];
    const changed = before === undefined || new Date(before.at).toDateString() !== new Date(a.at).toDateString();
    if (changed && (out.length === 0 || x - (out.at(-1)?.x ?? 0) >= gap)) {
      out.push({ x, at: a.at });
    }
  });
  return out;
}

export const RESULT_LABELS: Readonly<Record<AttemptView['result'], string>> = {
  verified: '검증 통과',
  done: '완료, 검증 전',
  failed: '실패하거나 중단',
  open: '진행 중',
};

export function attemptsText(items: readonly AttemptView[]): string {
  const n = (r: AttemptView['result']) => items.filter((a) => a.result === r).length;
  return `모두 ${items.length}번 시도했고 ${n('verified')}번이 검증을 통과했습니다. 실패하거나 중단한 ${n('failed')}번도 그대로 남깁니다.`;
}

export const attemptHref = (a: AttemptView) => (a.runId === null ? `/experiments?id=${a.experimentId}` : `/experiments?run=${a.runId}`);
