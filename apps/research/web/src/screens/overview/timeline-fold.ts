import type { TimelineItem } from '@api/views.ts';

/** 「최근 활동」에서 접었을 때 보이는 줄 수. */
export const TIMELINE_SHOWN = 5;

export interface TimelineRow {
  readonly item: TimelineItem;
  /** 이 줄로 묶은 같은 작업의 수(자기 포함). */
  readonly times: number;
  /** 그 가운데 실패하거나 중단한 수. */
  readonly bad: number;
}

const isBad = (t: TimelineItem) => t.status === 'FAILED' || t.status === 'ABORTED';

/** 잇따른 같은 작업을 가장 최근 것 한 줄로 묶는다(시험: test/timeline-fold.test.ts). 실행 중인 것은 묶지 않는다. */
export function foldTimeline(items: readonly TimelineItem[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const item of items) {
    const last = rows.at(-1);
    const bad = isBad(item) ? 1 : 0;
    if (last !== undefined && last.item.status !== 'RUNNING' && last.item.kind === item.kind && last.item.title === item.title) {
      rows[rows.length - 1] = { item: last.item, times: last.times + 1, bad: last.bad + bad };
    } else {
      rows.push({ item, times: 1, bad });
    }
  }
  return rows;
}

export function foldText(r: Pick<TimelineRow, 'times' | 'bad'>): string {
  return r.times === 1 ? '' : `최근 ${r.times}번${r.bad === 0 ? '' : ` 가운데 실패하거나 중단 ${r.bad}번`}`;
}
