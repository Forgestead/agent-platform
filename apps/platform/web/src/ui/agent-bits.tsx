import { type AgentSpec, BUILTIN_PREFIX, type Field } from '@forgestead/agent-core/api/teams.ts';
import type { ReactNode } from 'react';

import { Icon } from './bits.tsx';

const FIELD_ICON: Readonly<Record<Field, string>> = {
  lead: 'M6 21V4M6 5h12l-3 4 3 4H6',
  design: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3',
  dev: 'M8 7l-5 5 5 5M16 7l5 5-5 5',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.8-4.8',
  analyze: 'M4 20h16M7 16v-5M12 16V6M17 16v-8',
  write: 'M5 4h14M5 9h14M5 14h9M5 19h6',
  verify: 'M12 3l8 3v6c0 4.5-3.3 7.7-8 9-4.7-1.3-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5',
};

/** 분야가 같은 기본 에이전트를 구분하는 아이콘 */
const OWN_ICON: Readonly<Record<string, string>> = {
  front: 'M3 5h18v14H3zM3 9h18M6 7v.01',
  back: 'M4 5h16v5H4zM4 14h16v5H4zM7.5 7.5v.01M7.5 16.5v.01',
  dba: 'M5 6c0-1.7 3-3 7-3s7 1.3 7 3-3 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3 3 7 3s7-1.3 7-3',
  research: 'M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3',
  publish: 'M12 15V4M7.5 8.5L12 4l4.5 4.5M5 14v5h14v-5',
  verify: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
};

export const CLOSE_ICON = 'M6 6l12 12M18 6L6 18';
export const TRASH_ICON = 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13';
export const PLUS_ICON = 'M12 5v14M5 12h14';

export function Face({ a, size }: { readonly a: AgentSpec; readonly size: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`face ${size} f-${a.field}`}>
      <Icon d={OWN_ICON[a.id.slice(BUILTIN_PREFIX.length)] ?? FIELD_ICON[a.field]} size={{ sm: 18, md: 21, lg: 24 }[size]} />
    </span>
  );
}

interface ChoiceProps<T> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly id: T; readonly label: string }[];
  readonly disabled?: boolean;
  readonly onPick: (id: T) => void;
}

/** 하나를 고르는 한 줄짜리 선택 */
export function Choice<T extends string | null>({ label, value, options, disabled = false, onPick }: ChoiceProps<T>) {
  return (
    <Row label={label}>
      <span className="seg" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.id ?? ''}
            type="button"
            role="radio"
            aria-checked={o.id === value}
            className={`tab ${o.id === value ? 'sel' : ''}`}
            disabled={disabled}
            onClick={() => onPick(o.id)}
          >
            {o.label}
          </button>
        ))}
      </span>
    </Row>
  );
}

export function Row({ label, hint, children }: { readonly label: string; readonly hint?: string; readonly children: ReactNode }) {
  return (
    <div className="fld">
      <b>{label}</b>
      {children}
      {hint === undefined ? null : <span className="m">{hint}</span>}
    </div>
  );
}

interface PickProps {
  readonly on: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}

export function Pick({ on, disabled = false, onClick, children }: PickProps) {
  return (
    <button type="button" className={`pick ${on ? 'on' : ''}`} aria-pressed={on} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
