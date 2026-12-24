import { CLAIM_STANDING_LABELS, type ClaimChange, type RecapView } from '@api/harness.ts';

/** 「지난번 이후」의 글과 묶음(시험: test/recap.test.ts). */

/** 이보다 오래 비웠으면 주장별로 묶어 보인다. */
const LONG_DAYS = 7;

export function awayText(r: RecapView): string {
  return r.days >= 1 ? `지난 ${r.days}일` : '오늘';
}

/** 한 줄 요약: 끝난 작업과 실험, 정한 것, 더한 문헌의 수. 없는 것은 뺀다. */
export function recapCounts(r: RecapView): string[] {
  const out: [number, string][] = [
    [r.tasks.length, '작업'],
    [r.runs.done, '실험 완료'],
    [r.runs.failed, '실험 실패'],
    [r.decisions.length, '결정'],
    [r.papers, '새 문헌'],
  ];
  return out.filter(([n]) => n > 0).map(([n, label]) => `${label} ${n}${label === '새 문헌' ? '편' : '건'}`);
}

/** 주장 하나가 어떻게 바뀌었는가. */
export function moveText(c: ClaimChange): string {
  const to = CLAIM_STANDING_LABELS[c.to];
  const out: string[] = [];
  if (c.from === null) {
    out.push('새 주장입니다.');
  } else if (c.from !== c.to) {
    out.push(`${CLAIM_STANDING_LABELS[c.from]}에서 ${to}${c.to === 'SUPPORTED' ? '로' : '으로'} 바뀌었습니다.`);
  }
  if (c.verifiedNow !== c.verifiedBefore) {
    out.push(`검증된 근거가 ${c.verifiedBefore}건에서 ${c.verifiedNow}건이 됐습니다.`);
  }
  return out.join(' ');
}

export interface RecapGroup {
  /** 주장 ID. 주장에 닿지 않은 작업은 null. */
  readonly claim: string | null;
  readonly tasks: RecapView['tasks'];
}

/** 짧게 비웠으면 한 묶음, 오래 비웠으면 주장별로. 여러 주장에 걸친 작업은 첫 주장에 넣어 두 번 세지 않는다. */
export function recapGroups(r: RecapView): RecapGroup[] {
  if (r.tasks.length === 0) {
    return [];
  }
  if (r.days < LONG_DAYS) {
    return [{ claim: null, tasks: r.tasks }];
  }
  const groups = new Map<string | null, RecapView['tasks'][number][]>();
  for (const t of r.tasks) {
    const key = t.claims[0] ?? null;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b, 'ko', { numeric: true })))
    .map(([claim, tasks]) => ({ claim, tasks }));
}
