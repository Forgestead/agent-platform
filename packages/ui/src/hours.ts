import type { HourRange } from '@forgestead/agent-core/api/auto.ts';

/** 시작 시각을 고르면 끝 시각이 같아지지 않게 맞춘다(같으면 하루 종일과 구분되지 않는다). */
export function withHour(range: HourRange, key: 'from' | 'to', value: number): HourRange {
  const next = { ...range, [key]: value };
  return next.from === next.to ? { ...next, [key === 'from' ? 'to' : 'from']: (value + (key === 'from' ? 1 : 23)) % 24 } : next;
}
