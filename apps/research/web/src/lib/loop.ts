import type { HourRange, LoopView } from '@api/harness.ts';

/** 자동 진행 카드의 상태 배지(시험: test/loop.test.ts). */
export function loopBadge(v: LoopView): { readonly label: string; readonly cls: 'run' | 'wait' | 'gray' } {
  if (v.mode === 'OFF') {
    return { label: '꺼짐', cls: 'gray' };
  }
  if (v.mode === 'PAUSED') {
    return { label: '일시정지', cls: 'wait' };
  }
  return v.current === null && v.hold !== null ? { label: '대기 중', cls: 'gray' } : { label: '진행 중', cls: 'run' };
}

/** 한도, 시간대, 할 일 없음으로 쉴 때는 사람이 한 번 더 시킬 수 있다. 사용량 한도는 넘기지 못한다. */
export function canRunOnce(v: LoopView): boolean {
  return v.mode === 'ON' && v.current === null && v.hold !== null && v.hold.kind !== 'usage';
}

/** 시작 시각을 고르면 끝 시각이 같아지지 않게 맞춘다(같으면 하루 종일과 구분되지 않는다). */
export function withHour(range: HourRange, key: 'from' | 'to', value: number): HourRange {
  const next = { ...range, [key]: value };
  return next.from === next.to ? { ...next, [key === 'from' ? 'to' : 'from']: (value + (key === 'from' ? 1 : 23)) % 24 } : next;
}
