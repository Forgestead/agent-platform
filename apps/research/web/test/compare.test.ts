import { expect, test } from 'bun:test';

import type { ExperimentStatus } from '@api/research.ts';

import { baselineId, compareRows, deltaText, ownUnit, valueText } from '../src/charts/compare.ts';

const exp = (id: number, no: number, status: ExperimentStatus, metrics: Record<string, number>, unit: string | null = null) => ({
  id,
  no,
  title: `실험 ${no}`,
  status,
  metrics: Object.entries(metrics).map(([name, value]) => ({ name, value, unit })),
});

const runs = [
  exp(13, 3, 'FAILED', { val_acc: 0.61 }),
  exp(11, 1, 'DONE', { val_acc: 0.8, f1: 0.75, time: 300 }),
  exp(12, 2, 'DONE', { val_acc: 0.864, time: 250 }),
  exp(14, 4, 'PLANNED', {}),
];

test('기준 실험: 기본은 지표가 있는 가장 앞 완료 실험, 고른 것이 표에 있으면 그것', () => {
  expect(baselineId(runs, null)).toBe(11);
  expect(baselineId(runs, 12)).toBe(12);
  // 지표가 없는 실험이나 없는 id 를 기억하고 있으면 기본으로 돌아간다
  expect(baselineId(runs, 14)).toBe(11);
  expect(baselineId(runs, 999)).toBe(11);
  // 완료 실험이 없으면 지표가 있는 가장 앞 실험
  expect(baselineId([exp(1, 2, 'FAILED', { a: 1 }), exp(2, 1, 'ABORTED', { a: 2 })], null)).toBe(2);
  expect(baselineId([exp(1, 1, 'PLANNED', {})], null)).toBeNull();
});

test('표의 줄: 지표가 있는 실험을 번호순으로, 칸마다 값과 기준 대비 차이', () => {
  const rows = compareRows(runs, ['val_acc', 'f1', 'time'], 11);
  expect(rows.map((r) => r.no)).toEqual([1, 2, 3]);
  expect(rows.map((r) => r.baseline)).toEqual([true, false, false]);
  // 기준 줄은 차이가 없다
  expect(rows[0]?.cells.map((c) => c?.delta)).toEqual([null, null, null]);
  const second = rows[1]!;
  expect(second.cells[0]?.value).toBe(0.864);
  expect(second.cells[0]?.delta).toBeCloseTo(0.064, 10);
  // 그 실험에 없는 지표는 빈 칸
  expect(second.cells[1]).toBeNull();
  expect(second.cells[2]?.delta).toBe(-50);
  // 기준에 없는 지표는 차이를 내지 않는다
  const other = compareRows(runs, ['f1'], 12);
  expect(other.find((r) => r.no === 1)?.cells[0]).toMatchObject({ value: 0.75, delta: null });
});

test('기준이 없으면(null) 값만 싣는다', () => {
  expect(compareRows(runs, ['val_acc'], null).map((r) => r.cells[0]?.delta)).toEqual([null, null, null]);
});

test('차이 글: 부호를 꼭 붙이고, 같으면 ±0', () => {
  expect(deltaText(0.064)).toBe('+0.064');
  expect(deltaText(-50)).toBe('−50');
  expect(deltaText(0)).toBe('±0');
  // 부동소수 찌꺼기는 0 으로 본다
  expect(deltaText(0.1 + 0.2 - 0.3)).toBe('±0');
  expect(deltaText(1234.5)).toBe('+1,234.5');
  // 값 표기로는 0 이 되는 작은 차이도 차이로 적는다
  expect(deltaText(-0.00003)).toBe('−0.00003');
});

test('단위가 기준과 다른 칸은 차이를 세지 않고 그렇다고 표시한다', () => {
  const list = [
    exp(1, 1, 'DONE', { time: 300 }, 's'),
    exp(2, 2, 'DONE', { time: 5 }, 'min'),
    exp(3, 3, 'DONE', { time: 250 }, ' s '),
    exp(4, 4, 'DONE', { time: 280 }, null),
  ];
  const cells = compareRows(list, ['time'], 1).map((r) => r.cells[0]);
  expect(cells[0]).toMatchObject({ delta: null, unitDiffers: false });
  // 300 s 와 5 min 을 빼지 않는다
  expect(cells[1]).toMatchObject({ value: 5, unit: 'min', delta: null, unitDiffers: true });
  // 앞뒤 공백만 다른 단위는 같은 단위다
  expect(cells[2]).toMatchObject({ delta: -50, unitDiffers: false });
  // 한쪽만 단위가 있으면 같은 단위인지 모른다
  expect(cells[3]).toMatchObject({ delta: null, unitDiffers: true });
  // 둘 다 단위가 없으면 견준다
  const plain = compareRows([exp(1, 1, 'DONE', { a: 2 }), exp(2, 2, 'DONE', { a: 3 })], ['a'], 1);
  expect(plain[1]?.cells[0]).toMatchObject({ delta: 1, unitDiffers: false });
});

test('표의 값: 차이 줄과 같은 빼기 기호(U+2212)', () => {
  expect(valueText(-0.25)).toBe('−0.25');
  expect(deltaText(-0.25)).toBe('−0.25');
  expect(valueText(0.25)).toBe('0.25');
  expect(valueText(-1234.5)).toBe('−1,234.5');
  // 지수의 빼기는 기호가 아니다
  expect(valueText(-3e-7)).toBe('−3e-7');
  expect(valueText(3e-7)).toBe('3e-7');
});

test('칸에 붙이는 단위: 머리(다수 단위)와 다를 때만 그 칸의 단위', () => {
  expect(ownUnit('min', 's')).toBe('min');
  expect(ownUnit('s', 's')).toBeNull();
  expect(ownUnit(' s', 's')).toBeNull();
  expect(ownUnit('ms', null)).toBe('ms');
  expect(ownUnit(null, 's')).toBeNull();
  expect(ownUnit('  ', 's')).toBeNull();
});
