/** 런 비교 표(실험 x 지표)의 계산(순수 함수, 시험: test/compare.test.ts). */

import type { ExperimentStatus, MetricValue } from '@api/research.ts';

import { metricValue } from '../lib/format.ts';

export interface CompareExperiment {
  readonly id: number;
  readonly no: number;
  readonly title: string;
  readonly status: ExperimentStatus;
  readonly metrics: readonly MetricValue[];
}

export interface CompareCell {
  readonly value: number;
  readonly unit: string | null;
  /** 기준 실험의 같은 지표 대비 차이(값 - 기준). 기준 줄이거나, 기준에 그 지표가 없거나, 단위가 다르면 null. */
  readonly delta: number | null;
  /** 기준 실험에 같은 지표가 있지만 단위가 달라 차이를 세지 않았다. */
  readonly unitDiffers: boolean;
}

export interface CompareRow {
  readonly id: number;
  readonly no: number;
  readonly title: string;
  readonly status: ExperimentStatus;
  readonly baseline: boolean;
  /** 지표 이름 차례대로. 그 실험에 없는 지표는 null. */
  readonly cells: readonly (CompareCell | null)[];
}

const NOISE = 1e-12;
const byNo = (a: CompareExperiment, b: CompareExperiment) => a.no - b.no;
const measured = (experiments: readonly CompareExperiment[]) => experiments.filter((e) => e.metrics.length > 0).sort(byNo);
/** 단위 견주기: 앞뒤 공백은 보지 않고, 빈 글은 단위 없음이다. */
const unitKey = (unit: string | null): string | null => (unit === null || unit.trim() === '' ? null : unit.trim());

/**
 * 기준 실험: 기억해 둔 것(`saved`)이 표에 있으면 그것, 아니면 지표가 있는 가장 앞(번호가 작은) 완료 실험,
 * 완료 실험이 없으면 지표가 있는 가장 앞 실험. 지표가 있는 실험이 없으면 null.
 */
export function baselineId(experiments: readonly CompareExperiment[], saved: number | null): number | null {
  const rows = measured(experiments);
  if (saved !== null && rows.some((e) => e.id === saved)) {
    return saved;
  }
  return (rows.find((e) => e.status === 'DONE') ?? rows[0])?.id ?? null;
}

/** 표의 줄: 지표가 있는 실험을 번호순으로. 칸은 `names` 차례다. */
export function compareRows(experiments: readonly CompareExperiment[], names: readonly string[], baseline: number | null): CompareRow[] {
  const rows = measured(experiments);
  const base = new Map((rows.find((e) => e.id === baseline)?.metrics ?? []).map((m) => [m.name, m]));
  return rows.map((e) => {
    const own = new Map(e.metrics.map((m) => [m.name, m]));
    const isBase = e.id === baseline;
    return {
      id: e.id,
      no: e.no,
      title: e.title,
      status: e.status,
      baseline: isBase,
      cells: names.map((n) => {
        const m = own.get(n);
        if (m === undefined) {
          return null;
        }
        const b = isBase ? undefined : base.get(n);
        // 단위가 다른 값(300 s 와 5 min)은 빼지 않는다. 한쪽만 단위가 있어도 같은 단위인지 모르므로 다르게 본다
        const unitDiffers = b !== undefined && unitKey(b.unit) !== unitKey(m.unit);
        return { value: m.value, unit: m.unit, delta: b === undefined || unitDiffers ? null : m.value - b.value, unitDiffers };
      }),
    };
  });
}

/** 표 칸의 값: 지표 값 표기에 차이 줄({@link deltaText})과 같은 빼기 기호(U+2212)를 쓴다. 지수의 빼기(`3e-7`)는 그대로. */
export function valueText(value: number): string {
  return metricValue(value).replace(/^-/, '−');
}

/** 칸의 값 옆에 붙일 단위: 그 칸의 단위가 열 머리의 단위(다수 단위)와 다를 때만. 같거나 단위가 없으면 null. */
export function ownUnit(unit: string | null, header: string | null): string | null {
  const own = unitKey(unit);
  return own === null || own === unitKey(header) ? null : own;
}

/**
 * 차이 글: 부호를 꼭 붙인다(`+0.064`, `−50`, 같으면 `±0`). 높을수록 좋은지는 기록에 없어 좋고 나쁨은 말하지 않는다.
 * 빼기 기호는 숫자 폭에 맞는 U+2212 를 쓴다.
 */
export function deltaText(delta: number): string {
  const abs = Math.abs(delta);
  // 부동소수 찌꺼기(0.1 + 0.2 - 0.3)는 차이가 아니다
  if (!(abs >= NOISE)) {
    return '±0';
  }
  // 아주 작은 차이는 값 표기(소수 4자리)로는 0 이 되므로 유효 숫자 2자리로 적는다
  const text = abs < 0.001 ? String(Number(abs.toPrecision(2))) : metricValue(abs);
  return `${delta > 0 ? '+' : '−'}${text}`;
}
