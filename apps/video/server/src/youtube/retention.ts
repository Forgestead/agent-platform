import type { RetentionDrop, RetentionPoint } from '../api/performance.ts';
import type { Chapter } from '../render/captions.ts';

/** 맨 앞은 어느 영상이나 크게 줄어 나간 구간으로 치지 않는다. */
const OPENING = 0.05;
/** 나간 구간 하나의 길이(영상 길이에 대한 비율). */
const SPAN = 0.05;
/** 이만큼(시청 비율의 차이) 넘게 줄어야 나간 구간이다. */
const MIN_DROP = 0.05;
const DROPS_MAX = 2;

/** 시청자가 많이 나간 구간(많이 나간 것부터, 서로 겹치지 않게). */
export function retentionDrops(points: readonly RetentionPoint[], videoSec: number | null, chapters: readonly Chapter[]): RetentionDrop[] {
  const spans = points.flatMap((from) => {
    const to = points.find((p) => p.at >= from.at + SPAN - 1e-9);
    return from.at < OPENING || to === undefined || from.watch - to.watch < MIN_DROP ? [] : [{ from, to }];
  });
  spans.sort((a, b) => b.from.watch - b.to.watch - (a.from.watch - a.to.watch));
  const picked: typeof spans = [];
  for (const s of spans) {
    if (picked.length < DROPS_MAX && picked.every((p) => s.to.at <= p.from.at || s.from.at >= p.to.at)) {
      picked.push(s);
    }
  }
  return picked.map((s) => ({ ...s, chapter: videoSec === null ? null : chapterAt(chapters, s.from.at * videoSec) }));
}

function chapterAt(chapters: readonly Chapter[], sec: number): string | null {
  return chapters.findLast((c) => c.start <= sec)?.title ?? null;
}
