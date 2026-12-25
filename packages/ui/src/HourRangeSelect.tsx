import type { HourRange } from '@forgestead/agent-core/api/auto.ts';

import { withHour } from './hours.ts';

/** 처음 시간대를 정할 때의 값: 밤 10시부터 아침 7시까지. */
const NIGHT: HourRange = { from: 22, to: 7 };
const HOURS = Array.from({ length: 24 }, (_, h) => h);

export interface HourRangeSelectProps {
  readonly id: string;
  /** 시작과 끝 칸의 이름 앞에 읽을 말 */
  readonly label: string;
  /** null 이면 하루 종일 */
  readonly value: HourRange | null;
  readonly describedBy?: string;
  readonly disabled?: boolean;
  readonly onChange: (value: HourRange | null) => void;
}

/** 「하루 종일」 또는 시작 시각과 끝 시각. */
export function HourRangeSelect({ id, label, value, describedBy, disabled, onChange }: HourRangeSelectProps) {
  const hour = (key: 'from' | 'to', name: string) =>
    value === null ? null : (
      <select
        className="in sm"
        aria-label={`${label}, ${name}`}
        value={value[key]}
        disabled={disabled}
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
    <div className="row hour-range">
      <select
        id={id}
        className="in sm"
        value={value === null ? 'all' : 'range'}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === 'all' ? null : NIGHT)}
        aria-describedby={describedBy}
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
  );
}
