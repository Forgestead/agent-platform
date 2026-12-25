/**
 * 자동 진행의 공통 규칙: 하루의 시작, 도는 시간대, 진전 없이 이어진 횟수. 순수한 계산만 둔다.
 * 무엇을 한 번으로 세고 무엇을 진전으로 볼지는 플랫폼이 정한다.
 */
import type { HourRange } from '../api/auto.ts';

export function inHours(range: HourRange | null, at: Date): boolean {
  if (range === null || range.from === range.to) {
    return true;
  }
  const h = at.getHours();
  return range.from < range.to ? h >= range.from && h < range.to : h >= range.from || h < range.to;
}

export function hoursText(range: HourRange): string {
  return `${range.from}시~${range.to}시`;
}

/** 0~23시의 정수 둘인가 */
export function validHours(range: HourRange): boolean {
  return [range.from, range.to].every((h) => Number.isInteger(h) && h >= 0 && h <= 23);
}

/** 이 PC 의 시각으로 그날의 처음. */
export function dayStart(at: Date): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

/** 한 번의 결과. `skip` 은 진전을 따지지 않는 것(사람을 기다림, 취소)이라 세지 않는다. */
export type Attempt = 'progress' | 'none' | 'skip';

/** 진전 없이 이어진 횟수. `attempts` 는 최근 것부터. `since`(밀리초) 까지 끝난 것은 세지 않는다(사람이 계속하라고 한 때). */
export function stalled(attempts: Iterable<{ readonly result: Attempt | undefined; readonly endedAt: number }>, since: number): number {
  let n = 0;
  for (const { result, endedAt } of attempts) {
    if (result === undefined || result === 'skip') {
      continue;
    }
    if (result === 'progress' || endedAt <= since) {
      break;
    }
    n++;
  }
  return n;
}
