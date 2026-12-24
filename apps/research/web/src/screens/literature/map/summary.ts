import { type CheckState, type Coverage, OVERLAP_ALERT } from '@api/research.ts';
import type { ComparisonsView, ComparisonView, LiteratureRunView } from '@api/views.ts';

/** 「한눈에」 화면의 계산: 짧은 이름, 겹침 순, 비교 기준별 빈자리, 연도와 주제 표, 진행 단계(시험: test/literature-map.test.ts). */

/** 그림의 점 옆에 적는 이름: 「Lewis 2020」. 저자가 없으면 제목의 앞부분. */
export function shortName(c: Pick<ComparisonView, 'authors' | 'referenceTitle' | 'referenceYear'>): string {
  const first = c.authors[0]?.trim() ?? '';
  const family = /^[\p{Script=Hangul}\s]+$/u.test(first)
    ? first
    : (first.includes(',') ? first.split(',')[0]! : (first.split(/\s+/).at(-1) ?? '')).trim();
  const chars = [...c.referenceTitle];
  const name = family !== '' ? family : chars.length <= 14 ? c.referenceTitle : `${chars.slice(0, 13).join('')}…`;
  return c.referenceYear === null ? name : `${name} ${c.referenceYear}`;
}

/** 많이 겹치는 것부터. 같으면 관련도, 최근 연도 순. 겹침이 없는 옛 기록은 뒤. */
export function byOverlap(items: readonly ComparisonView[]): ComparisonView[] {
  return [...items].sort(
    (a, b) => (b.overlap ?? 0) - (a.overlap ?? 0) || b.relevance - a.relevance || (b.referenceYear ?? 0) - (a.referenceYear ?? 0),
  );
}

export const isAlert = (c: Pick<ComparisonView, 'overlap'>) => (c.overlap ?? 0) >= OVERLAP_ALERT;

export interface AxisSummary {
  readonly name: string;
  readonly description: string;
  readonly full: number;
  readonly partial: number;
  /** 이 기준으로 비교한 문헌 수. 0 이면 아직 알 수 없다. */
  readonly known: number;
  /** 비교한 문헌 어디에도 없는 기준. */
  readonly onlyMine: boolean;
}

export function coverageOf(c: Pick<ComparisonView, 'coverage'>, axis: string): Coverage | null {
  return c.coverage.find((x) => x.axis === axis)?.level ?? null;
}

export function axisSummary(d: Pick<ComparisonsView, 'axes' | 'items'>): AxisSummary[] {
  return d.axes.map((a) => {
    const levels = d.items.map((c) => coverageOf(c, a.name)).filter((l) => l !== null);
    const full = levels.filter((l) => l === 'FULL').length;
    const partial = levels.filter((l) => l === 'PARTIAL').length;
    return { ...a, full, partial, known: levels.length, onlyMine: levels.length > 0 && full + partial === 0 };
  });
}

export function yearRange(items: readonly ComparisonView[]): string {
  const years = items.flatMap((c) => (c.referenceYear === null ? [] : [c.referenceYear]));
  if (years.length === 0) {
    return '–';
  }
  const [min, max] = [Math.min(...years), Math.max(...years)];
  return min === max ? String(min) : `${min}–${max}`;
}

export interface YearColumn {
  readonly label: string;
  readonly has: (year: number | null) => boolean;
}

export interface ThemeTable {
  readonly columns: readonly YearColumn[];
  readonly rows: readonly { readonly theme: string; readonly count: number; readonly cells: readonly (readonly ComparisonView[])[] }[];
}

const NO_THEME = '주제 없음';

/** 주제(줄)와 연도(칸)의 표. 칸이 `maxYears` 를 넘으면 오래된 해를 「2015 이전」 하나로 모은다. 비는 해도 칸을 두어 간격이 보인다. */
export function themeTable(items: readonly ComparisonView[], maxYears = 8): ThemeTable {
  const years = items.flatMap((c) => (c.referenceYear === null ? [] : [c.referenceYear]));
  const columns: YearColumn[] = [];
  if (years.length > 0) {
    const max = Math.max(...years);
    let from = Math.min(...years);
    if (max - from + 1 > maxYears) {
      from = max - maxYears + 2;
      const last = from - 1;
      columns.push({ label: `${last} 이전`, has: (y) => y !== null && y <= last });
    }
    for (let year = from; year <= max; year++) {
      columns.push({ label: String(year), has: (y) => y === year });
    }
  }
  if (items.some((c) => c.referenceYear === null)) {
    columns.push({ label: '연도 미상', has: (y) => y === null });
  }
  const groups = new Map<string, ComparisonView[]>();
  for (const c of byOverlap(items)) {
    const theme = c.theme ?? NO_THEME;
    groups.set(theme, [...(groups.get(theme) ?? []), c]);
  }
  const rows = [...groups]
    .sort(([a, x], [b, y]) => Number(a === NO_THEME) - Number(b === NO_THEME) || y.length - x.length || a.localeCompare(b))
    .map(([theme, list]) => ({ theme, count: list.length, cells: columns.map((col) => list.filter((c) => col.has(c.referenceYear))) }));
  return { columns, rows };
}

/** 문헌 하나의 검증 요약: 볼 것이 남았으면 그것을, 아니면 가장 나쁜 결과를 앞세운다. 판단이 없으면 null. */
export function checkSummary(c: Pick<ComparisonView, 'evidence' | 'overlapCheck'>): CheckState | null {
  const states = [...c.evidence.map((e) => e.state), ...(c.overlapCheck === null ? [] : [c.overlapCheck.state])];
  return (['PENDING', 'NO_SOURCE', 'DIFFERS', 'CONFIRMED'] as const).find((s) => states.includes(s)) ?? null;
}

export const RUN_STEPS = ['찾기', '추가', '분석', '비교', '원문 검증'] as const;
const STEP_OF: Readonly<Record<string, number>> = { FINDING: 0, ADDING: 1, ANALYZING: 2, COMPARING: 3, VERIFYING: 4 };

/** 진행 중인 단계(0부터). 끝났으면 null. */
export function runStep(run: LiteratureRunView | null): number | null {
  return run === null ? null : (STEP_OF[run.state] ?? null);
}

/** 지금 하는 일 한 줄. */
export function runText(run: LiteratureRunView): string {
  switch (run.state) {
    case 'FINDING':
      return `연구 폴더를 읽고 웹에서 논문을 찾고 있습니다${run.found > 0 ? `(지금까지 ${run.found}편)` : ''}.`;
    case 'ADDING':
      return `실제로 있는 논문인지 확인하고 서재에 추가하고 있습니다(${run.added + run.held}/${run.found}편).`;
    case 'ANALYZING':
      return `PDF를 읽고 분석하고 있습니다(${run.analyzed}/${run.toAnalyze}편).`;
    case 'COMPARING':
      return '내 연구와 비교하고 있습니다.';
    case 'VERIFYING':
      return '비교한 내용이 원문과 맞는지 다른 Claude가 확인하고 있습니다.';
    case 'DONE':
      return run.found === 0 ? '새로 추가할 논문을 찾지 못했습니다.' : `논문 ${run.found}편을 찾아 ${run.added}편을 서재에 추가했습니다.`;
    case 'STOPPED':
      return `중단했습니다. 서재에 추가한 ${run.added}편은 그대로 있습니다.`;
    case 'FAILED':
      return '선행연구 찾기에 실패했습니다.';
  }
}
