import { type HourRange, type LoopView, MAX_DAILY_ROUNDS } from '@api/harness.ts';

import { withHour } from '../lib/loop.ts';

export interface LoopPatch {
  readonly dailyRounds?: number;
  readonly hours?: HourRange | null;
  readonly measureHours?: HourRange | null;
}

/** 처음 시간대를 정할 때의 값: 밤 10시부터 아침 7시까지. */
const NIGHT: HourRange = { from: 22, to: 7 };
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** 프로젝트 설정의 「자동 진행」: 하루 한도, 진행하는 시간대, 측정 실험을 시작하는 시간대. */
export function LoopFields({
  view,
  patch,
  onChange,
}: {
  readonly view: LoopView;
  readonly patch: LoopPatch;
  readonly onChange: (patch: LoopPatch) => void;
}) {
  return (
    <>
      <div className="field">
        <label className="lb" htmlFor="ps-rounds">
          하루 최대 횟수
        </label>
        <input
          id="ps-rounds"
          className="in sm lp-num"
          type="number"
          min={1}
          max={MAX_DAILY_ROUNDS}
          value={patch.dailyRounds ?? view.dailyRounds}
          onChange={(e) => onChange({ ...patch, dailyRounds: e.target.valueAsNumber })}
          aria-describedby="ps-rounds-h"
        />
        <div className="hint" id="ps-rounds-h">
          에이전트가 스스로 다음 할 일을 골라 진행하는 횟수입니다. 직접 요청한 일은 세지 않습니다.
        </div>
      </div>
      <Range
        id="ps-hours"
        label="진행하는 시간대"
        hint="이 시간대 밖에서는 새 할 일을 시작하지 않습니다. 진행 중인 작업은 끝까지 합니다."
        value={patch.hours === undefined ? view.hours : patch.hours}
        onChange={(hours) => onChange({ ...patch, hours })}
      />
      <Range
        id="ps-measure"
        label="측정 실험을 시작하는 시간대"
        hint="실행 시간처럼 PC 상태에 영향을 받는 실험입니다. PC를 쓰지 않는 시간대로 정하면 값이 덜 흔들립니다."
        value={patch.measureHours === undefined ? view.measureHours : patch.measureHours}
        onChange={(measureHours) => onChange({ ...patch, measureHours })}
      />
    </>
  );
}

function Range({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly value: HourRange | null;
  readonly onChange: (value: HourRange | null) => void;
}) {
  const hour = (key: 'from' | 'to', name: string) =>
    value === null ? null : (
      <select
        className="in sm"
        aria-label={`${label}, ${name}`}
        value={value[key]}
        onChange={(e) => onChange(withHour(value, key, Number(e.target.value)))}
      >
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {h}시
          </option>
        ))}
      </select>
    );
  return (
    <div className="field">
      <label className="lb" htmlFor={id}>
        {label}
      </label>
      <div className="row lp-range">
        <select
          id={id}
          className="in sm"
          value={value === null ? 'all' : 'range'}
          onChange={(e) => onChange(e.target.value === 'all' ? null : NIGHT)}
          aria-describedby={`${id}-h`}
        >
          <option value="all">하루 종일</option>
          <option value="range">시간대 지정</option>
        </select>
        {value === null ? null : (
          <>
            {hour('from', '시작')}
            <span>부터</span>
            {hour('to', '끝')}
            <span>까지</span>
          </>
        )}
      </div>
      <div className="hint" id={`${id}-h`}>
        {hint}
      </div>
    </div>
  );
}
