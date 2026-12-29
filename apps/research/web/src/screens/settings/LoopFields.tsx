import { type HourRange, type LoopView, MAX_DAILY_ROUNDS } from '@api/harness.ts';
import { HourRangeSelect } from '@forgestead/ui/HourRangeSelect.tsx';
import { useId } from 'react';

export interface LoopPatch {
  readonly dailyRounds?: number;
  readonly hours?: HourRange | null;
  readonly measureHours?: HourRange | null;
}

/** 연구 설정의 「자동 진행」: 하루 한도, 진행하는 시간대, 측정 실험을 시작하는 시간대. */
export function LoopFields({
  view,
  patch,
  onChange,
}: {
  readonly view: LoopView;
  readonly patch: LoopPatch;
  readonly onChange: (patch: LoopPatch) => void;
}) {
  const uid = useId();
  return (
    <>
      <div className="field">
        <label className="lb" htmlFor={`${uid}-rounds`}>
          하루 최대 횟수
        </label>
        <input
          id={`${uid}-rounds`}
          className="in sm lp-num"
          type="number"
          min={1}
          max={MAX_DAILY_ROUNDS}
          value={patch.dailyRounds ?? view.dailyRounds}
          onChange={(e) => onChange({ ...patch, dailyRounds: e.target.valueAsNumber })}
          aria-describedby={`${uid}-rounds-h`}
        />
        <div className="hint" id={`${uid}-rounds-h`}>
          에이전트가 스스로 다음 할 일을 골라 진행하는 횟수입니다. 직접 요청한 일은 세지 않습니다.
        </div>
      </div>
      <Range
        id={`${uid}-hours`}
        label="진행하는 시간대"
        hint="이 시간대 밖에서는 새 할 일을 시작하지 않습니다. 진행 중인 작업은 끝까지 합니다."
        value={patch.hours === undefined ? view.hours : patch.hours}
        onChange={(hours) => onChange({ ...patch, hours })}
      />
      <Range
        id={`${uid}-measure`}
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
  return (
    <div className="field">
      <label className="lb" htmlFor={id}>
        {label}
      </label>
      <HourRangeSelect id={id} label={label} value={value} describedBy={`${id}-h`} onChange={onChange} />
      <div className="hint" id={`${id}-h`}>
        {hint}
      </div>
    </div>
  );
}
