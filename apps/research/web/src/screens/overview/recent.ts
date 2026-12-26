import type { RecapView } from '@api/harness.ts';
import { jobKindLabel } from '@api/research.ts';
import type { TimelineItem } from '@api/views.ts';

import { stripKind } from '../../lib/format.ts';
import { moveText, recapCounts } from '../../lib/recap.ts';
import { foldTimeline } from './timeline-fold.ts';

/** 「최근 달라진 것」의 줄(순수 함수, 시험: test/overview-home.test.ts). */

export const RECENT_SHOWN = 3;

export interface RecentLine {
  readonly key: string;
  readonly text: string;
  /** 끝난 것이 아닐 때만. */
  readonly status: TimelineItem['status'] | null;
  readonly at: number | null;
}

/** 센 것 한 줄이 먼저, 이어서 상태가 바뀐 주장과 새로 알게 된 것. */
export function recapLines(r: RecapView): RecentLine[] {
  const counts = recapCounts(r);
  const texts = [
    ...(counts.length === 0 ? [] : [counts.join(', ')]),
    ...r.claims.map((c) => `${c.title}: ${moveText(c)}`),
    ...r.decisions.map((d) => `${d.title}: ${d.result}`),
    ...r.findings,
  ];
  return texts.slice(0, RECENT_SHOWN).map((text, i) => ({ key: `recap-${i}`, text, status: null, at: null }));
}

export function timelineLines(timeline: readonly TimelineItem[]): RecentLine[] {
  return foldTimeline(timeline)
    .slice(0, RECENT_SHOWN)
    .map(({ item: t }) => {
      const label = jobKindLabel(t.kind);
      const title = stripKind(t.title, label);
      return {
        key: `job-${t.id}`,
        text: title === label ? label : `${label}: ${title}`,
        status: t.status === 'DONE' ? null : t.status,
        at: t.startedAt ?? t.createdAt,
      };
    });
}
