import type { AutoLimits, AutoLimitsView } from '@forgestead/agent-core/api/auto.ts';

import { HourRangeSelect } from './HourRangeSelect.tsx';

const DAILY = [1, 2, 3, 5, 10, 20];

export interface AutoLimitFieldsProps {
  readonly view: AutoLimitsView;
  /** 하루 한도 칸의 이름(`하루에 시작할 이슈`) */
  readonly dailyLabel: string;
  /** 세는 말(`개`, `편`) */
  readonly unit: string;
  readonly busy: boolean;
  readonly onChange: (limits: AutoLimits) => void;
}

/** 플랫폼의 자동 진행 한도: 시간대와 하루 횟수. 고르면 바로 저장한다. */
export function AutoLimitFields({ view, dailyLabel, unit, busy, onChange }: AutoLimitFieldsProps) {
  const { hours, daily, today, hold } = view;
  // 목록에 없는 값도 고른 채로 보인다
  const choices = daily === null || DAILY.includes(daily) ? DAILY : [...DAILY, daily].sort((a, b) => a - b);
  return (
    <div className="auto-limits">
      <label htmlFor="auto-hours">진행하는 시간대</label>
      <HourRangeSelect
        id="auto-hours"
        label="진행하는 시간대"
        value={hours}
        disabled={busy}
        onChange={(next) => onChange({ hours: next, daily })}
      />
      <label htmlFor="auto-daily">{dailyLabel}</label>
      <div className="row">
        <select
          id="auto-daily"
          className="in sm"
          value={daily ?? ''}
          disabled={busy}
          onChange={(e) => onChange({ hours, daily: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value="">제한 없음</option>
          {choices.map((n) => (
            <option key={n} value={n}>
              {n}
              {unit}까지
            </option>
          ))}
        </select>
        <span>
          오늘 {today}
          {unit}
        </span>
      </div>
      {hold === null ? null : <p>{hold}</p>}
    </div>
  );
}
