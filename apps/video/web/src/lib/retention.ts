import type { RetentionPoint } from '@api/performance.ts';

import { seconds } from './format.ts';

/** 시청 지속 그래프의 계산(순수 함수). */

export function percent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

/** 세로축의 끝. 다시 본 구간은 100%를 넘으므로 그만큼 늘린다. */
export function scaleMax(points: readonly RetentionPoint[]): number {
  return Math.ceil(Math.max(1, ...points.map((p) => p.watch)) * 5) / 5;
}

/** 100x100 자리의 꺾은선. */
export function linePoints(points: readonly RetentionPoint[], max: number): string {
  return points.map((p) => `${(p.at * 100).toFixed(2)},${(100 - (p.watch / max) * 100).toFixed(2)}`).join(' ');
}

/** 그 자리(0~1)에서 가장 가까운 점의 차례. */
export function nearest(points: readonly RetentionPoint[], at: number): number {
  return points.reduce((best, p, i) => (Math.abs(p.at - at) < Math.abs(points[best]!.at - at) ? i : best), 0);
}

/** 영상의 자리: 길이를 알면 시각, 모르면 비율. */
export function placeText(at: number, videoSec: number | null): string {
  return videoSec === null ? percent(at) : seconds(Math.round(at * videoSec));
}
